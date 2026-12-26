// ==========================================================================
// Layout Studio 3D — Chế độ Kéo-Thả & Tự Xây Mặt Bằng Đa Tầng
// Tính năng mới:
// 1. Tự xây mặt bằng: Kéo vẽ Sàn, Phòng kín, Tường tự do (hỗ trợ nhập số đo), Cửa, Cầu thang
// 2. Phân loại sàn PBR: Sàn Ô Gạch (nhập cỡ bất kỳ 60x60, 80x80...), Epoxy tĩnh điện ESD, Tôn nhám chống trượt
// 3. Đa tầng / Gác lửng (Levels) + Cầu thang tự khoét lỗ thông sàn + Tách lớp tầng
// 4. Tự động gióng thẳng hàng & căn đều khoảng cách kiểu Excel / PowerPoint (Smart Align)
// 5. Lệnh Zoom kiểu AutoCAD (Phím Z quét vùng, Z->E hoặc Đúp chuột giữa Toàn cảnh, Z->S Vật chọn)
// 6. Xếp chồng vật thể (Stacking: Pallet, Thùng liệu, Mặt bàn) + Liên kết kéo Cha-Con
// ==========================================================================

import { DOMAINS, FLOOR_SURFACE_TYPES } from '../core/catalog.js';
import {
  t,
  getLang,
  setLang,
  onLangChange,
  applyDomI18n,
  getGroupLabel,
  getSurfaceName,
  getMarkingName,
  getLocalizedAssetName,
  getLocalizedProjectTpl,
  getLocalizedJigType,
  getLocalizedRailDevice,
  getLocalizedMountedAcc,
  getLocalizedAccRow,
  getLocalizedOpPreset,
  formatLineLabel,
  localizeSimStatus,
  localizeProjectName,
  localizeLevelName
} from '../core/i18n.js';
import { PROJECT_TEMPLATES, uid } from '../core/schema.js';
import { loadLibrary, deleteLibraryPart } from '../core/library.js';
import {
  ASSET_GROUPS,
  loadAssetContracts,
  getEffectiveContract,
  getConveyorPitchSpec,
  normalizeLabelKey,
  splitLabelList,
  parseLineZoneTag,
  computeTaktSecFromUph,
  buildLineZonesIndex,
  buildInputStreamsIndex,
  createDefaultRouting,
  ensureRoutingGraph,
  getRoutingForLine,
  resolveOpRoutingRule,
  getFinalRoutingLabel,
  computeLineResourceSummary,
  computeLineBalanceData,
  isContainerCapablePart,
  isUnderrideLiftablePart,
  getDefaultContainerCapacity,
  isVehicleCapablePart,
  isManualPushConveyor,
  isCurvedConveyorPart,
  isFixedNonStretchConveyor,
  isSemiAutoMachinePart,
  isFlexibleMachinePart,
  isOperatorPushedVehicle,
  isChairPart,
  getEditableSizeMode,
  getBodyStyleOptionsForPart,
  supportsAutoRiserPillars,
  isCrowdGroupPart,
  isWaypointPinPart,
  isSemiAutoGlueDispenserPart,
  isElevatorPart,
  isMultiPurposeOpPart
} from '../core/assetContract.js';
import { computeCurvedConveyorSpec } from '../parts/specializedConveyors.js';
import { FLOOR_MARKING_TYPES, FLOOR_MARKING_BY_ID, isPalletLikePart } from '../sim/vehicleFlow.js';
import { FactoryStore } from '../core/state.js';
import {
  degToRad,
  snapToGrid,
  applyOrthoPoint,
  getPartWorldPorts,
  findMagneticPortSnap,
  getPartSupportSurfaces,
  isReturnOrCrossConveyorPart,
  isStackableOnSurfacePart,
  isStairShape,
  isStairPart,
  isRailingPart,
  isPartitionPart,
  isOfficeDeskRowPart,
  isTrashChutePart,
  resolveTrashChuteSpan,
  isOutdoorChuteStyle,
  interpolateChutePathZ,
  buildDefaultChutePathMm,
  analyzeChutePath,
  evaluateChuteJamRisk,
  projectPointOntoWallSegmentMm,
  findWallOsnapPointMm,
  cleanAndMergeWallPathMm,
  findArchitecturalMagneticSnap,
  getStairGeometryMetrics,
  pointInSlab2D,
  transformSlabPolys,
  worldToPartLocal2D,
  partLocalToWorld2D,
  snapBoxOntoSupportSurface,
  findConveyorEndSnap,
  computeUpperChainSpan,
  computeSelectionSpan
} from '../core/snap.js';
import { FactoryScene3D } from '../view3d/scene3d.js';
import { studioThumbRenderer, compactCatalogTitle, BATCH_OP_ASSET_ID } from '../view3d/thumbRenderer.js';
import { ViewCube3D } from '../ui/viewCube.js';
import { FactorySimEngine } from '../sim/simEngine.js';
import { exportAutoCadDxf, exportProjectJson, parseAndValidateProjectJson, detectDroppedJsonKind } from '../io/projectStore.js';
import {
  saveCustomPartIdb,
  collectReferencedCustomAssets,
  registerEphemeralSharedAssets,
  clearEphemeralSharedAssets,
  getEphemeralSharedPartIds,
  persistEphemeralSharedAssetsToIdb,
  saveUnderlayIdb,
  loadAllUnderlaysIdb,
  deleteUnderlayIdb
} from '../io/idbAssetStore.js';
import {
  processBlueprintImage,
  parseDxfUnderlay,
  computeTwoPointCalibration,
  findUnderlaySnapPointMm
} from '../view3d/blueprintUnderlay.js';
import {
  normalizeShareCode,
  isValidShareCode,
  generateRandomShareCode,
  getSavedShareRecord,
  listSavedShareRecords,
  packShareBundle,
  unpackShareBundle,
  publishShareBundle,
  fetchShareBundle,
  deleteShareCode,
  buildShareUrl,
  downloadFcadBundle
} from '../io/cloudShare.js';
import { CinemaRecorder } from '../io/cinemaRecorder.js';
import { PartImportController } from '../import/importPart.js';
import { computeSmartAlignment } from './smartAlign.js';
import {
  nextSequentialOpCode,
  computeSmartDuplicateOpPose,
  computeBatchOpPlacements,
  computeAutoStackSlotOnLinkedPallets
} from './opPlacement.js';
import { bakeModuleThumbnails, getParametricModuleForPart } from '../parts/registry.js';
import {
  DEFAULT_ACCESSORIES,
  ACCESSORY_ROWS,
  LINE_JIG_TYPES,
  LINE_JIG_BY_ID,
  RAIL_DEVICE_TYPES,
  RAIL_DEVICE_BY_ID,
  MOUNTED_ACC_TYPES,
  MOUNTED_ACC_BY_ID,
  normalizeMountedItems,
  setMountedItemCount,
  normalizeAccessories,
  estimateOperators,
  isStraightConveyorPart,
  supportsFullStraightAccessories,
  supportsSlopedConveyorPart,
  getConveyorSlopeMetrics
} from '../parts/conveyorAccessories.js';

// Quạt ion nhỏ đã chuyển thành phụ kiện kéo trượt trực tiếp trên băng tải -> bỏ khỏi menu danh mục!
const HIDDEN_CATALOG_ASSET_IDS = new Set(['STN_IONIZER_01']);
import { BELT_CONVEYOR_1M_MODULE } from '../parts/beltConveyor1m.js';
import { renderThumbnailDataUrl } from '../import/normalize.js';
import { iconSvg, partIconKey, hydrateIcons } from '../ui/icons.js';
import { FlowchartRoutingEditor } from '../ui/flowchartEditor.js';
import { makeDraggablePanel } from '../ui/draggablePanel.js';
import { PopupManager, setAnimatedVisibility } from '../ui/popupManager.js';

hydrateIcons(document);
const popups = new PopupManager();
let lastPickAnchor = null;       // Tọa độ chuột thực khi click chọn thiết bị
let lastSelToolbarKey = '';      // Nhận diện đổi đối tượng để đặt lại popup cạnh con trỏ
let suppressSelToolbarOnce = false; // Ẩn tạm #selToolbar khi chuột phải mở trực tiếp #accPanel

const MM = 0.001;
const GRID_STEP = 250;
const DRAG_THRESHOLD_PX = 6;

const store = new FactoryStore();
const stage = document.getElementById('stage');
const canvas = document.getElementById('threeCanvas');

let THREE = null;
let ready = false;

// workspaceMode: 'furnish' (Thiết kế gộp Bố trí + Mặt bằng) | 'sim' (Mô phỏng)
let workspaceMode = 'furnish';
// buildTool: null | 'slab' | 'room' | 'wall' | 'zone_5s' | 'aisle_5s' | 'edit_slab'
let buildTool = null;
// activeLayoutCat (trong tab Mặt bằng của menu chuột phải): 'floor' | 'marking'
let activeLayoutCat = 'floor';
const layoutCfg = {
  drawFloor: true,
  drawWall: false,
  markMode: 'zone_5s' // 'zone_5s' | 'aisle_5s'
};
let lastArchEditAnchor = null;
const isBuildToolActive = () => workspaceMode === 'furnish' && Boolean(buildTool);

const st = {
  mode: 'idle',          // 'idle' | 'trayDrag' | 'placing' | 'pressPart' | 'movePart' | 'zoomWin' | 'drawRect' | 'drawWall'
  tpl: null,
  ghostRot: 0,
  ghost: null,
  ghostValid: true,
  candidate: null,       // { x, y, z, rotDeg }
  blockedBy: null,
  avatar: null,
  press: null,
  movingId: null,
  stackedFollowers: [],  // [{ id, dx, dy, dz }] đi theo khi kéo Pallet/Bàn bên dưới!
  zoomStart: null,       // { sx, sy } khi quét khung Zoom phím Z
  rectStart: null,       // { x, y } khi kéo vẽ Sàn hoặc Phòng
  rectPreviewMesh: null,
  wallPts: [],           // [{ x, y }, ...] khi chấm vẽ Tường tự do
  wallLengthTyped: '',   // Bộ đệm gõ số mét trực tiếp khi vẽ tường
  vehRouteId: null,      // ID xe đang vẽ lộ trình dẫn hướng
  vehRoutePts: [],       // [{ x, y }, ...] các điểm dẫn hướng cho xe nâng / AGV
  chuteDrawPartId: null, // ID ống trượt đang vẽ lại tuyến (null = tạo ống mới)
  chuteDrawStyle: 'outdoor_round',
  chuteDrawDiameterMm: 600,
  chuteDrawBaseLvId: 'lv-1',
  chuteDrawTopLvId: null,
  chuteDrawBaseElevMm: 0,
  chuteDrawTopDzMm: 4350,
  chuteDrawBotDzMm: 1020,
  chuteDrawPts: [],      // [{ x, y }, ...] các điểm thế giới mm khi vẽ tuyến ống trượt 3D
  chuteNodeDrag: null,   // { partId, nodeIdx, origDz } khi kéo nút điều khiển xanh trên ống trượt 3D
  preferredTierIndex: null, // Tầng ưu tiên khi bấm phím T trên xe đẩy / kệ nhiều tầng
  lastPointer: null,     // { x, y, altKey } lưu vị trí con trỏ gần nhất để cập nhật tức thì khi bấm T / R
  batchPlan: null        // Kế hoạch rải Nhiều OP (OPR_BATCH_MULTI_01) theo băng tải
};

let activeTab = 'all';
let activeGroupFilter = 0; // 0 = Tất cả 10 nhóm, 1..10 = lọc nhóm
let trayCollapsed = false;
let searchQuery = '';
let toastTimer = null;

// ==================== TIỆN ÍCH ====================
function toast(msg, bad = false, critical = false) {
  // Đảm bảo khung nhìn sạch 100%: không hiện thông báo lặp lại thao tác người dùng; chỉ báo khi gặp lỗi tệp/hệ thống nghiêm trọng
  if (!critical || !msg) return;
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('bad', Boolean(bad));
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function hint(_msg, _bad = false) {
  const el = document.getElementById('placeHint');
  if (el) el.classList.add('hidden');
}

function fmtM(mm) {
  const m = mm / 1000;
  return Number.isInteger(m) ? `${m}` : m.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
}

function isOverCanvas(clientX, clientY) {
  return document.elementFromPoint(clientX, clientY) === canvas;
}

/**
 * Đọc ô nhập cỡ gạch: gõ 60 (cm) hay 600 (mm) đều chuẩn hóa đúng về 600 mm!
 */
function parseTileInputToMm(rawVal) {
  const n = Math.max(5, parseFloat(rawVal) || 60);
  return n >= 180 ? Math.round(n) : Math.round(n * 10);
}

// ==================== MẶT PHẲNG TẦNG ĐANG LÀM VIỆC ====================
const groundPlane = { plane: null, hit: null };

function syncGroundPlaneToActiveLevel() {
  if (!groundPlane.plane) return;
  const visElevM = store.getLevelElevationMm(store.activeLevelId) * MM;
  // Phương trình mặt phẳng n·p + constant = 0 -> Y = visElevM => constant = -visElevM
  groundPlane.plane.constant = -visElevM;
}

function groundPointAt(clientX, clientY) {
  syncGroundPlaneToActiveLevel();
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const ok = scene3d.raycaster.ray.intersectPlane(groundPlane.plane, groundPlane.hit);
  if (!ok) return null;
  return { x: groundPlane.hit.x / MM, y: groundPlane.hit.z / MM };
}

function partHitAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.pickables, false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const id = h.object?.userData?.partId;
    const p = store.getPart ? store.getPart(id) : store.factory.parts.find(x => x.id === id);
    if (!p) continue;
    const visLvId = scene3d.resolveHitVisualLevelId
      ? scene3d.resolveHitVisualLevelId(h.object, p)
      : (p.levelId || 'lv-1');
    const isUpperPortalHit = visLvId !== (p.levelId || 'lv-1');
    const hitInteractive = isUpperPortalHit
      ? (store.isLevelInteractive ? store.isLevelInteractive(visLvId) : true)
      : store.isPartInteractive(p);
    if (!hitInteractive) continue;
    if (slabOcc && slabOcc.levelId !== visLvId && slabOcc.distance + 0.025 < h.distance) continue;
    return { part: p, visualLevelId: visLvId, object: h.object, distance: h.distance };
  }
  return null;
}

function partAtPointer(clientX, clientY) {
  return partHitAtPointer(clientX, clientY)?.part || null;
}

function slabAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.slabPickables || [], false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const sid = h.object?.userData?.slabId;
    const s = (store.factory.slabs || []).find(x => x.id === sid);
    if (!s || !store.isSlabInteractive(s)) continue;
    const sLv = s.levelId || 'lv-1';
    if (slabOcc && slabOcc.levelId !== sLv && slabOcc.distance + 0.025 < h.distance) continue;
    return s;
  }
  return null;
}

function markingAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.markingPickables || [], false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const mid = h.object?.userData?.markingId;
    const m = (store.factory.floorMarkings || []).find(x => x.id === mid);
    if (!m || !store.isMarkingInteractive(m)) continue;
    const mLv = m.levelId || 'lv-1';
    if (slabOcc && slabOcc.levelId !== mLv && slabOcc.distance + 0.025 < h.distance) continue;
    return m;
  }
  return null;
}

function aisleAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.aislePickables || [], false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const pid = h.object?.userData?.pathId;
    const p = (store.factory.paths || []).find(x => x.id === pid);
    if (!p || !store.isPathInteractive(p)) continue;
    const pLv = p.levelId || 'lv-1';
    if (slabOcc && slabOcc.levelId !== pLv && slabOcc.distance + 0.025 < h.distance) continue;
    return p;
  }
  return null;
}

function wallAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.wallPickables || [], false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const pid = h.object?.userData?.pathId;
    const p = (store.factory.paths || []).find(x => x.id === pid);
    if (!p || !store.isPathInteractive(p)) continue;
    const pLv = p.levelId || 'lv-1';
    if (slabOcc && slabOcc.levelId !== pLv && slabOcc.distance + 0.025 < h.distance) continue;
    return p;
  }
  return null;
}

function structHandleAtPointer(clientX, clientY) {
  if (store.floorPickerOpen) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  const slabOcc = scene3d.getOpaqueSlabOccluder ? scene3d.getOpaqueSlabOccluder(scene3d.raycaster) : null;
  const hits = scene3d.raycaster.intersectObjects(scene3d.structHandlePickables || [], false);
  for (const h of hits) {
    if (scene3d._isObjectChainVisible && !scene3d._isObjectChainVisible(h.object)) continue;
    const sh = h.object?.userData?.structHandle;
    if (!sh) continue;
    const hLv = scene3d.resolveHitVisualLevelId ? scene3d.resolveHitVisualLevelId(h.object, null) : (store.activeLevelId || 'lv-1');
    if (slabOcc && slabOcc.levelId !== hLv && slabOcc.distance + 0.025 < h.distance) continue;
    if (sh.kind === 'slab' && sh.id) {
      const s = (store.factory.slabs || []).find(x => x.id === sh.id);
      if (s && !store.isSlabInteractive(s)) continue;
    } else if (sh.kind === 'marking' && sh.id) {
      const m = (store.factory.floorMarkings || []).find(x => x.id === sh.id);
      if (m && !store.isMarkingInteractive(m)) continue;
    } else if ((sh.kind === 'path' || sh.kind === 'path_mid') && sh.id) {
      const p = (store.factory.paths || []).find(x => x.id === sh.id);
      if (p && !store.isPathInteractive(p)) continue;
    }
    return sh;
  }
  return null;
}

function cursorForStructHandle(sh) {
  if (!sh) return 'default';
  if (sh.kind === 'path' || sh.kind === 'path_mid') return 'pointer';
  const h = sh.handle;
  if (h === 'nw' || h === 'se') return 'nwse-resize';
  if (h === 'ne' || h === 'sw') return 'nesw-resize';
  if (h === 'e' || h === 'w') return 'ew-resize';
  if (h === 'n' || h === 's') return 'ns-resize';
  return 'pointer';
}

function snapPathEndpointToExisting(pt, kind, excludeId = null, tolMm = 260) {
  let best = null;
  let bestD = tolMm;
  const lvId = store.activeLevelId || 'lv-1';
  for (const p of store.factory.paths || []) {
    if (!p || p.id === excludeId || p.kind !== kind || (p.levelId || 'lv-1') !== lvId) continue;
    const pts = p.points || [];
    for (const ep of [pts[0], pts[pts.length - 1]]) {
      if (!ep) continue;
      const d = Math.hypot(ep.x - pt.x, ep.y - pt.y);
      if (d <= bestD) {
        bestD = d;
        best = { x: ep.x, y: ep.y };
      }
    }
  }
  if (best) return best;
  if (kind === 'wall' && store.snapPointToStructuralAnchors) {
    const anch = store.snapPointToStructuralAnchors(pt, lvId, Math.max(tolMm, 320), 250);
    if (anch?.snapped) return { x: anch.x, y: anch.y };
  }
  return pt;
}

// Kho cục bộ lớp phủ Nền Bản Vẽ 2D theo từng tầng (tách biệt hoàn toàn khỏi store.factory & Undo)
const blueprintUnderlays = new Map();
const _underlayRawDxfCache = new Map();
// Kho cục bộ các Đường gióng căn khoảng cách (phím L — tách biệt khỏi mô phỏng & vật cản)
const cadGuideLines = [];

function findGuideLineSnapMm(xMm, yMm, levelId, tolMm = 320) {
  let best = null;
  let bestD = tolMm;
  const lv = levelId || store.activeLevelId || 'lv-1';
  for (let i = 0; i < cadGuideLines.length; i++) {
    const ln = cadGuideLines[i];
    if (!ln || (ln.levelId || 'lv-1') !== lv) continue;
    const cands = [
      { x: ln.ax, y: ln.ay },
      { x: ln.bx, y: ln.by },
      { x: Math.round((ln.ax + ln.bx) * 0.5), y: Math.round((ln.ay + ln.by) * 0.5) }
    ];
    for (const c of cands) {
      const d = Math.hypot(c.x - xMm, c.y - yMm);
      if (d <= bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best;
}

function syncGuideLinesTo3D() {
  if (!scene3d || typeof scene3d.setGuideLinesOverlay !== 'function') return;
  const lvId = store.activeLevelId || 'lv-1';
  const lvElev = store.getLevelElevationMm ? store.getLevelElevationMm(lvId) : 0;
  const activeLines = cadGuideLines.filter(ln => ln && (ln.levelId || 'lv-1') === lvId);
  scene3d.setGuideLinesOverlay(activeLines, lvElev);
}

function getLowerFloorWallPathsForLevel(levelId = null) {
  const lvId = levelId || store.activeLevelId || 'lv-1';
  const activeElev = store.getLevelRealElevationMm
    ? store.getLevelRealElevationMm(lvId)
    : (store.getLevelElevationMm ? store.getLevelElevationMm(lvId) : 0);
  return (store.factory.paths || []).filter((p) => {
    if (!p || p.kind !== 'wall' || (p.levelId || 'lv-1') === lvId) return false;
    const pElev = store.getLevelRealElevationMm
      ? store.getLevelRealElevationMm(p.levelId || 'lv-1')
      : (store.getLevelElevationMm ? store.getLevelElevationMm(p.levelId || 'lv-1') : 0);
    return pElev < activeElev - 50;
  });
}

function resolveWallSnapAt(gp, lastPt = null, altKey = false, excludePathId = null, draftPts = []) {
  if (!gp) {
    scene3d.setActiveSnapAnchorHighlight?.(null);
    return { x: 0, y: 0, snapped: false, kind: 'grid', fromLower: false, closedLoop: false, otrackGuides: [] };
  }
  const lvId = store.activeLevelId || 'lv-1';
  const visElev = store.getLevelElevationMm(lvId);
  const activeWalls = (store.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lvId);
  const lowerWalls = getLowerFloorWallPathsForLevel(lvId);
  const activeElev = store.getLevelRealElevationMm ? store.getLevelRealElevationMm(lvId) : visElev;
  const slabRects = [];
  for (const sl of store.factory.slabs || []) {
    if (!sl) continue;
    const sLv = sl.levelId || 'lv-1';
    if (sLv === lvId) {
      slabRects.push({ x: sl.x, y: sl.y, w: sl.w, d: sl.d, fromLower: false });
    } else {
      const sElev = store.getLevelRealElevationMm ? store.getLevelRealElevationMm(sLv) : store.getLevelElevationMm(sLv);
      if (sElev < activeElev - 50) {
        slabRects.push({ x: sl.x, y: sl.y, w: sl.w, d: sl.d, fromLower: true });
      }
    }
  }
  const activeGuides = cadGuideLines.filter(ln => ln && (ln.levelId || 'lv-1') === lvId);
  const underlaySnap = (!altKey && blueprintUnderlays.size > 0)
    ? findUnderlaySnapPointMm(blueprintUnderlays, lvId, gp.x, gp.y, 300)
    : null;

  const res = findWallOsnapPointMm(gp, {
    lastPt,
    draftPts,
    wallPaths: activeWalls,
    lowerWallPaths: lowerWalls,
    slabRects,
    guideLines: activeGuides,
    underlaySnap,
    excludePathId,
    gridStep: 250,
    altFree: Boolean(altKey)
  });

  if (res.snapped) {
    scene3d.setActiveSnapAnchorHighlight?.({ x: res.x, z: res.y, fromLower: res.fromLower }, visElev, res.kind);
  } else {
    scene3d.setActiveSnapAnchorHighlight?.(null);
  }
  return res;
}

function formatWallOsnapBadge(res) {
  if (!res || !res.snapped) return '';
  if (res.closedLoop) return `□ ${t('osnap_close_loop')}`;
  if (res.fromLower && res.kind === 'corner') return `□ ${t('snap_lower_wall_anchor')}`;
  if (res.kind === 'corner') return `□ ${t('osnap_corner')}`;
  if (res.kind === 'intersection') return `× ${t('osnap_intersection')}`;
  if (res.kind === 'midpoint') return `△ ${t('osnap_midpoint')}`;
  if (res.kind === 'perp') return `⊥ ${t('osnap_perp')}`;
  if (res.kind === 'edge') return `⊥ ${t('osnap_edge')}`;
  if (res.kind === 'otrack') return `◇ ${t('osnap_otrack')}`;
  return '';
}

function copyLowerFloorWallsToActiveLevel() {
  const lvId = store.activeLevelId || 'lv-1';
  const activeElev = store.getLevelRealElevationMm
    ? store.getLevelRealElevationMm(lvId)
    : store.getLevelElevationMm(lvId);
  const sortedLvs = [...(store.factory.levels || [])]
    .filter(l => l && l.id !== lvId)
    .map(l => ({
      id: l.id,
      elev: store.getLevelRealElevationMm ? store.getLevelRealElevationMm(l.id) : (Number(l.elevation) || 0)
    }))
    .filter(l => l.elev < activeElev - 50)
    .sort((a, b) => b.elev - a.elev);

  let srcWalls = [];
  for (const candLv of sortedLvs) {
    const found = (store.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === candLv.id && (p.points?.length || 0) >= 2);
    if (found.length) {
      srcWalls = found;
      break;
    }
  }
  if (!srcWalls.length) {
    toast(t('wall_copy_lower_none'), true);
    return;
  }

  const lv = store.getActiveLevel();
  const wallHM = Math.max(0.5, Math.min(15, parseFloat(document.getElementById('inpWallHeightM')?.value) || ((lv?.height || 3600) / 1000)));
  const wallH = Math.round(wallHM * 1000);
  const existingOnLv = (store.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lvId);
  const newEntries = [];
  let addedSegs = 0;

  for (const sw of srcWalls) {
    const cleaned = cleanAndMergeWallPathMm(sw.points, [...existingOnLv, ...newEntries], { tolMm: 60, minSegMm: 80 });
    for (const poly of cleaned.polylines) {
      if (poly.length < 2) continue;
      const nw = {
        id: uid('wall'),
        kind: 'wall',
        levelId: lvId,
        layer: '1_COLUMN_WALL',
        zoneId: store.activeZoneId,
        width: sw.width || 200,
        height: wallH,
        points: poly
      };
      newEntries.push(nw);
      addedSegs += poly.length - 1;
    }
  }
  if (!newEntries.length) {
    toast(t('wall_overlap_trimmed', { n: srcWalls.length }));
    return;
  }
  store.snapshot();
  for (const nw of newEntries) {
    store.factory.paths.push(nw);
  }
  store.selectedPathId = newEntries[newEntries.length - 1].id;
  store.emit('geometry');
  toast(t('wall_copy_lower_ok', { n: addedSegs }));
}

function snapBuildPointToAnchors(gp, gridStep = 500, altKey = false) {
  if (!gp) return { x: 0, y: 0, snapped: false, fromLower: false, guides: [] };
  if (altKey) {
    scene3d.setActiveSnapAnchorHighlight?.(null);
    return {
      x: Math.round(gp.x / 50) * 50,
      y: Math.round(gp.y / 50) * 50,
      snapped: false,
      fromLower: false,
      guides: []
    };
  }
  const visElev = store.getLevelElevationMm(store.activeLevelId);
  if (cadGuideLines.length > 0) {
    const gSnap = findGuideLineSnapMm(gp.x, gp.y, store.activeLevelId, 300);
    if (gSnap) {
      scene3d.setActiveSnapAnchorHighlight?.({ x: gSnap.x, z: gSnap.y }, visElev);
      return { x: gSnap.x, y: gSnap.y, snapped: true, fromLower: false, guides: [] };
    }
  }
  if (store.snapPointToStructuralAnchors) {
    const res = store.snapPointToStructuralAnchors(gp, store.activeLevelId, 340, gridStep);
    if (!res.snapped && blueprintUnderlays.size > 0) {
      const uSnap = findUnderlaySnapPointMm(blueprintUnderlays, store.activeLevelId, gp.x, gp.y, 350);
      if (uSnap) {
        scene3d.setActiveSnapAnchorHighlight?.({ x: uSnap.x, z: uSnap.y }, visElev);
        return { x: uSnap.x, y: uSnap.y, snapped: true, fromLower: false, guides: [] };
      }
    }
    scene3d.setActiveSnapAnchorHighlight?.(res.snapped ? { x: res.x, z: res.y } : null, visElev);
    return res;
  }
  if (blueprintUnderlays.size > 0) {
    const uSnap = findUnderlaySnapPointMm(blueprintUnderlays, store.activeLevelId, gp.x, gp.y, 350);
    if (uSnap) {
      scene3d.setActiveSnapAnchorHighlight?.({ x: uSnap.x, z: uSnap.y }, visElev);
      return { x: uSnap.x, y: uSnap.y, snapped: true, fromLower: false, guides: [] };
    }
  }
  return {
    x: snapToGrid(gp.x, gridStep),
    y: snapToGrid(gp.y, gridStep),
    snapped: false,
    fromLower: false,
    guides: []
  };
}

// ==================== XẾP CHỒNG (STACKING) & VA CHẠM 3D ====================
function footprint(p, shrink = 30) {
  const r = degToRad(p.rotDeg || 0);
  const c = Math.cos(r), s = Math.sin(r);
  const hl = Math.max(10, p.l / 2 - shrink);
  const hw = Math.max(10, p.w / 2 - shrink);
  return [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([a, b]) => ({
    x: p.x + a * c - b * s,
    y: p.y + a * s + b * c
  }));
}

function polysOverlap(A, B) {
  for (const poly of [A, B]) {
    for (let i = 0; i < 4; i++) {
      const p1 = poly[i], p2 = poly[(i + 1) % 4];
      const nx = p2.y - p1.y, ny = p1.x - p2.x;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const q of A) { const d = q.x * nx + q.y * ny; minA = Math.min(minA, d); maxA = Math.max(maxA, d); }
      for (const q of B) { const d = q.x * nx + q.y * ny; minB = Math.min(minB, d); maxB = Math.max(maxB, d); }
      if (maxA < minB || maxB < minA) return false;
    }
  }
  return true;
}

function verticalRangesOverlap(a, b, margin = 25) {
  const az0 = (a.z || 0) + margin;
  const az1 = (a.z || 0) + a.h - margin;
  const bz0 = (b.z || 0) + margin;
  const bz1 = (b.z || 0) + b.h - margin;
  return az0 < bz1 && bz0 < az1;
}

/**
 * Tìm bề mặt đỡ hợp lệ (Pallet, Thùng liệu khác, Mặt bàn thao tác, Kệ) bên dưới vật đang kéo
 * để tự động nâng Z đặt chồng lên trên!
 */
/**
 * Kiểm tra vật thể có thể đặt lên Mặt bàn / Thái bản / Rãnh nhỏ / Tầng xe đẩy & Kệ không
 * (loại trừ Băng tải lớn, Nhân sự OP, Xe nâng, Máy sàn cao > 1.35m, và kiểm tra khoảng hở chiều cao tầng kệ!)
 */
function canRestOnWorkSurface(cand, surfaceKind, sf = null, hostPart = null) {
  const aid = String(cand.assetId || '');
  if (surfaceKind === 'seat') {
    return isOperatorPart(cand);
  }
  if (surfaceKind === 'aux_conveyor_deck') {
    // Cho phép đặt băng tải phụ gọn (±11cm) lên TRÊN hoặc sát DƯỚI mặt băng tải chính (kể cả quay ngang 90° bắc cầu sang chuyền đối diện!)
    // Không bao giờ bẹp băng tải hồi Jig (gầm thấp hoặc hồi ngang/chuyển ngang) thành băng phụ 110mm!
    return isStraightConveyorPart(cand) && !isReturnOrCrossConveyorPart(cand);
  }
  if (surfaceKind === 'stair_landing') {
    return isStairPart(cand);
  }
  if (isOperatorPart(cand) || isVehiclePart(cand) || isAnyConveyorPart(cand) || isLifterPart(cand)) return false;
  if (cand.shape === 'column' || isStairPart(cand)) return false;
  if (surfaceKind === 'trough') {
    return (cand.l || 400) <= 950 && (cand.w || 300) <= 480 && (cand.h || 250) <= 650;
  }
  if (surfaceKind === 'shelf' || surfaceKind === 'mat_shelf') {
    return (cand.l || 500) <= 1200 && (cand.w || 360) <= 650 && (cand.h || 300) <= 850;
  }
  if (surfaceKind === 'rack_tier') {
    if (cand.shape === 'cart' || cand.shape === 'rack' || aid === 'STR_ESD_CART_01' || aid === 'STR_FLOW_RACK_01' || aid === 'STR_PALLET_RACK_01' || aid === 'STR_SHELF_MEDIUM_01') return false;
    const maxH = sf?.maxItemH || 950;
    const maxL = hostPart ? hostPart.l * 1.25 : 2800;
    const maxW = sf?.maxItemW || (hostPart ? hostPart.w * 1.28 : 1400);
    const fitsNormal = (cand.l || 400) <= maxL && (cand.w || 300) <= maxW;
    const fitsRotated = (cand.w || 300) <= maxL && (cand.l || 400) <= maxW;
    return (cand.h || 200) <= maxH && (fitsNormal || fitsRotated) && !aid.startsWith('MCH_REFLOW') && !aid.startsWith('MCH_CURING');
  }
  if (surfaceKind === 'tabletop') {
    if (isStackableOnSurfacePart(cand)) return true;
    return (cand.h || 300) <= 1300 && !aid.startsWith('MCH_REFLOW') && !aid.startsWith('MCH_CURING');
  }
  return true;
}

/**
 * Giao điểm chính xác giữa tia 3D từ camera (ray) và mặt phẳng ngang ở cao độ worldElevMm (mm)
 */
function intersectRayAtElevMm(ray, worldElevMm) {
  if (!ray || !ray.origin || !ray.direction) return null;
  if (Math.abs(ray.direction.y) < 1e-4) return null;
  const planeY = worldElevMm * MM;
  const t = (planeY - ray.origin.y) / ray.direction.y;
  if (!(t > 0.04)) return null;
  return {
    x: (ray.origin.x + ray.direction.x * t) / MM,
    y: (ray.origin.z + ray.direction.z * t) / MM,
    rayDistM: t
  };
}

/**
 * Nếu part đang nằm trên (hoặc chồng qua khay trung gian trên) một Xe đẩy / Kệ nhiều tầng,
 * trả về { host, tiers, currentTierIndex } để kiểm tra khoảng hở khoang & đổi tầng nhanh.
 */
function getMultiTierHostInfo(part) {
  if (!part?.supportPartId) return null;
  let curId = part.supportPartId;
  let guard = 0;
  const seen = new Set([part.id]);
  while (curId && !seen.has(curId) && guard < 10) {
    seen.add(curId);
    const sup = store.factory.parts.find(x => x.id === curId);
    if (!sup) break;
    const tiers = getPartSupportSurfaces(sup)
      .filter(s => s.kind === 'rack_tier')
      .sort((a, b) => a.topZ - b.topZ);
    if (tiers.length >= 2) {
      let currentTierIndex = 0;
      for (let i = 0; i < tiers.length; i++) {
        if ((part.z || 0) >= tiers[i].topZ - 35) currentTierIndex = i;
      }
      return { host: sup, tiers, currentTierIndex };
    }
    curId = sup.supportPartId || null;
    guard += 1;
  }
  return null;
}

function getRemainingRackBayHeadroomMm(partOnRack, surfaceTopZ) {
  const info = getMultiTierHostInfo(partOnRack);
  if (!info) return Infinity;
  const tier = info.tiers[info.currentTierIndex];
  if (!tier) return Infinity;
  const bayCeilingZ = tier.topZ + (tier.maxItemH || 950);
  return bayCeilingZ - surfaceTopZ;
}

function computeSnappedPlacementOnSurface(cand, p, sf, lx, lz, probeX, probeY, altBypass, excludeSet = new Set()) {
  let nextX = cand.x;
  let nextY = cand.y;
  let nextRot = cand.rotDeg;
  let guides = [];
  let snapped = false;

  if (sf.kind === 'seat') {
    nextX = p.x;
    nextY = p.y;
    // Nếu ghế có tựa lưng (STN_ESD_CHAIR_01) -> xoay OP đúng hướng tựa lưng của ghế;
    // Nếu ghế đôn tròn 360° (STN_ESD_STOOL_01) -> giữ nguyên hướng mặt OP đang chọn!
    nextRot = sf.hasBackrest ? (p.rotDeg || 0) : (cand.rotDeg || 0);
    snapped = true;
    return { x: nextX, y: nextY, rotDeg: nextRot, guides, snapped };
  }

  if (sf.kind === 'aux_conveyor_deck') {
    const pRot = ((p.rotDeg || 0) % 360 + 360) % 360;
    const cRot = ((cand.rotDeg || 0) % 360 + 360) % 360;
    // Cho phép xoay đủ 4 góc 0° / 90° / 180° / 270° -> trượt dọc song song HOẶC bắc ngang 90° chuyển liệu sang chuyền đối diện!
    const relQuarter = Math.round(((cRot - pRot + 360) % 360) / 90) % 4;
    nextRot = altBypass ? cand.rotDeg : ((pRot + relQuarter * 90) % 360);
    const isCross90 = relQuarter % 2 === 1;

    // Căn từ tính thông minh dọc theo băng tải gốc (mép trái, tâm, mép phải băng gốc & tâm các thiết bị kề cận)
    const hostHalfL = (p.l || 1000) * 0.5;
    const candHalfAlong = isCross90 ? ((cand.w || 480) * 0.5) : ((cand.l || 1000) * 0.5);
    let snappedLx = altBypass ? lx : snapToGrid(lx, 50);
    if (!altBypass) {
      const snapTargets = [
        0,
        -hostHalfL + candHalfAlong,
        hostHalfL - candHalfAlong,
        -hostHalfL,
        hostHalfL
      ];
      let bestSnap = null;
      let bestD = 160;
      for (const tx of snapTargets) {
        const d = Math.abs(lx - tx);
        if (d < bestD) { bestD = d; bestSnap = tx; }
      }
      if (bestSnap !== null) {
        snappedLx = Math.round(bestSnap);
        const g1 = partLocalToWorld2D(p, snappedLx, -(p.w || 600) * 0.9);
        const g2 = partLocalToWorld2D(p, snappedLx, (p.w || 600) * 0.9);
        guides.push({ kind: 'align', x1: Math.round(g1.x), y1: Math.round(g1.y), x2: Math.round(g2.x), y2: Math.round(g2.y) });
      }
    }

    let snappedLz = altBypass ? lz : 0;
    if (isCross90 && !altBypass) {
      snappedLz = Math.abs(lz) <= 180 ? 0 : snapToGrid(lz, 50);
    }

    const wPos = partLocalToWorld2D(p, snappedLx, snappedLz);
    nextX = Math.round(wPos.x);
    nextY = Math.round(wPos.y);
    snapped = true;
    return { x: nextX, y: nextY, rotDeg: nextRot, guides, snapped };
  }

  if (sf.kind === 'trough' || sf.kind === 'shelf' || sf.kind === 'mat_shelf') {
    const pRot = ((p.rotDeg || 0) % 360 + 360) % 360;
    const cRot = ((cand.rotDeg || 0) % 360 + 360) % 360;
    const relQuarter = Math.round(((cRot - pRot + 360) % 360) / 90) % 2;
    nextRot = altBypass ? cand.rotDeg : ((pRot + relQuarter * 90) % 360);
    const itemAlong = relQuarter === 1 ? cand.w : cand.l;
    const minLx = sf.lxMin + 30 + Math.min(160, itemAlong * 0.35);
    const maxLx = sf.lxMax - 30 - Math.min(160, itemAlong * 0.35);
    const snappedLx = altBypass ? lx : Math.max(minLx, Math.min(maxLx, snapToGrid(lx, 50)));
    const snappedLz = altBypass ? lz : sf.centerLz;
    const wPos = partLocalToWorld2D(p, snappedLx, snappedLz);
    nextX = Math.round(wPos.x);
    nextY = Math.round(wPos.y);
  } else if (sf.kind === 'rack_tier' || sf.kind === 'tabletop') {
    const res = snapBoxOntoSupportSurface(cand, p, sf, lx, lz, store.factory.parts || [], excludeSet, altBypass);
    nextX = res.x;
    nextY = res.y;
    nextRot = res.rotDeg;
    guides = res.guides || [];
    snapped = Boolean(res.snapped);
  } else if (sf.kind === 'stack_top') {
    const isSameBoxStack = (
      !isPalletLikePart(p) &&
      (cand.stackable || cand.shape === p.shape) &&
      cand.l >= p.l * 0.84 &&
      cand.w >= p.w * 0.84
    );
    const centerSnapDist = Math.min(p.l, p.w) * 0.44;
    if (!altBypass && isSameBoxStack && Math.hypot(probeX - p.x, probeY - p.y) <= centerSnapDist) {
      nextX = p.x;
      nextY = p.y;
      nextRot = p.rotDeg || 0;
    } else if (isPalletLikePart(p) || cand.l < p.l * 0.88 || cand.w < p.w * 0.88) {
      const res = snapBoxOntoSupportSurface(cand, p, sf, lx, lz, store.factory.parts || [], excludeSet, altBypass);
      nextX = res.x;
      nextY = res.y;
      nextRot = res.rotDeg;
      guides = res.guides || [];
      snapped = Boolean(res.snapped);
    } else {
      const wPos = partLocalToWorld2D(p, Math.max(-p.l * 0.45, Math.min(p.l * 0.45, lx)), Math.max(-p.w * 0.45, Math.min(p.w * 0.45, lz)));
      nextX = altBypass ? Math.round(wPos.x) : snapToGrid(wPos.x, 50);
      nextY = altBypass ? Math.round(wPos.y) : snapToGrid(wPos.y, 50);
    }
  }

  return { x: nextX, y: nextY, rotDeg: nextRot, guides, snapped };
}

/**
 * Tìm bề mặt đỡ hợp lệ (Rãnh nhỏ 10cm, Thái bản 30cm, Mặt bàn thao tác, Tầng 1/2/3 Xe đẩy & Kệ, Pallet, Thùng liệu)
 * Kết hợp cắt tia 3D trực tiếp tại cao độ từng tầng kệ + tự rơi xuống tầng trống + phím T khóa/đổi tầng!
 */
function findStackingSupport(cand, excludeSet, rawPt = null, altBypass = false, ray = null, visLevelElevMm = 0, preferredTierIdx = null) {
  if (cand.mount === 'wall' || cand.mount === 'ceiling') return null;
  if (cand.shape === 'column') return null;

  const fallbackX = rawPt ? rawPt.x : cand.x;
  const fallbackY = rawPt ? rawPt.y : cand.y;
  const fpCandFloor = footprint({ ...cand, x: fallbackX, y: fallbackY }, 35);

  let best = null;
  let bestRank = -Infinity;

  for (const p of store.factory.parts) {
    if (excludeSet.has(p.id)) continue;
    if ((p.levelId || 'lv-1') !== (cand.levelId || 'lv-1')) continue;
    if (store.getPartDisplayState(p) === 'hidden') continue;

    const surfaces = getPartSupportSurfaces(p, cand);
    if (!surfaces.length) continue;

    const validRackTiers = surfaces.filter(s => s.kind === 'rack_tier' && canRestOnWorkSurface(cand, 'rack_tier', s, p));
    const isMultiTierHost = validRackTiers.length >= 2;

    // Nếu người dùng đã bấm phím T chọn tầng cụ thể, kiểm tra xem tia chuột có trỏ trúng bất kỳ tầng nào (hoặc thân) của xe/kệ p không
    if (isMultiTierHost && preferredTierIdx !== null && preferredTierIdx !== undefined) {
      let hitsAnyTierOfP = false;
      for (const tSf of validRackTiers) {
        const rHit = intersectRayAtElevMm(ray, visLevelElevMm + tSf.topZ);
        const px = rHit ? rHit.x : fallbackX;
        const py = rHit ? rHit.y : fallbackY;
        const loc = worldToPartLocal2D(p, px, py);
        if (loc.lx >= tSf.lxMin - 60 && loc.lx <= tSf.lxMax + 60 && loc.lz >= tSf.lzMin - 60 && loc.lz <= tSf.lzMax + 60) {
          hitsAnyTierOfP = true;
          break;
        }
      }
      if (!hitsAnyTierOfP) {
        const floorLoc = worldToPartLocal2D(p, fallbackX, fallbackY);
        if (Math.abs(floorLoc.lx) <= p.l * 0.55 && Math.abs(floorLoc.lz) <= p.w * 0.55) {
          hitsAnyTierOfP = true;
        }
      }
      if (hitsAnyTierOfP) {
        const chosenSf = validRackTiers[((preferredTierIdx % validRackTiers.length) + validRackTiers.length) % validRackTiers.length];
        const rHit = intersectRayAtElevMm(ray, visLevelElevMm + chosenSf.topZ);
        const px = rHit ? rHit.x : fallbackX;
        const py = rHit ? rHit.y : fallbackY;
        const loc = worldToPartLocal2D(p, px, py);
        const snapped = computeSnappedPlacementOnSurface(cand, p, chosenSf, loc.lx, loc.lz, px, py, altBypass, excludeSet);
        const rank = 5_000_000 - (rHit ? rHit.rayDistM * 100 : 0);
        if (rank > bestRank) {
          bestRank = rank;
          best = {
            support: p,
            surface: chosenSf,
            topZ: chosenSf.topZ,
            x: snapped.x,
            y: snapped.y,
            rotDeg: snapped.rotDeg,
            guides: snapped.guides || [],
            snapped: Boolean(snapped.snapped),
            isMultiTier: true
          };
        }
        continue;
      }
    }

    let hitRackTierOnP = false;
    for (const sf of surfaces) {
      if (!canRestOnWorkSurface(cand, sf.kind, sf, p)) continue;
      if (sf.kind === 'stack_top' && (cand.h || 200) > getRemainingRackBayHeadroomMm(p, sf.topZ)) continue;

      const rHit = intersectRayAtElevMm(ray, visLevelElevMm + sf.topZ);
      const probeX = rHit ? rHit.x : fallbackX;
      const probeY = rHit ? rHit.y : fallbackY;
      const { lx, lz } = worldToPartLocal2D(p, probeX, probeY);

      if (sf.kind === 'aux_conveyor_deck') {
        const auxDecks = surfaces.filter(s => s.kind === 'aux_conveyor_deck');
        // Chỉ chạy 1 lần cho cặp Trên/Dưới để chọn đúng tầng (mặc định Trên +11cm, bấm T đổi sang Dưới -11cm!)
        if (sf !== auxDecks[0]) continue;
        const isOrigHost = Boolean(cand.supportPartId && cand.supportPartId === p.id);
        const isMovingSlim = Boolean(cand.deckPos === 'upper' || cand.deckPos === 'lower' || cand.upperDeck);
        const chosenIdx = (preferredTierIdx !== null && preferredTierIdx !== undefined)
          ? (((preferredTierIdx % auxDecks.length) + auxDecks.length) % auxDecks.length)
          : (cand.deckPos === 'lower' ? 1 : 0);
        const chosenSf = auxDecks[chosenIdx] || sf;
        // Ưu tiên trượt mượt dọc theo băng tải gốc (hành lang bắt rộng hơn cho băng phụ đang gắn trên băng gốc!)
        const candPt = { x: fallbackX, y: fallbackY };
        const deckHit = (!isMovingSlim && rHit) ? rHit : candPt;
        const deckLoc = worldToPartLocal2D(p, deckHit.x, deckHit.y);
        const floorLoc = worldToPartLocal2D(p, fallbackX, fallbackY);
        const bodyHalfL = Math.max(220, (p.l || 1000) * 0.5 + (isOrigHost ? 900 : 280));
        const bodyHalfW = isOrigHost
          ? Math.max(1150, (p.w || 600) * 1.65)
          : isMovingSlim
            ? Math.max(680, (p.w || 600) * 1.10)
            : Math.max(240, (p.w || 600) * 0.72);
        const overUpper = Math.abs(deckLoc.lx) <= bodyHalfL && Math.abs(deckLoc.lz) <= bodyHalfW;
        const overFloor = Math.abs(floorLoc.lx) <= bodyHalfL && Math.abs(floorLoc.lz) <= bodyHalfW;
        if (!overUpper && !overFloor) continue;
        const useLx = overUpper ? deckLoc.lx : floorLoc.lx;
        const useLz = overUpper ? deckLoc.lz : floorLoc.lz;
        const snapped = computeSnappedPlacementOnSurface(cand, p, chosenSf, useLx, useLz, deckHit.x, deckHit.y, altBypass, excludeSet);
        const testCand = {
          ...cand,
          x: snapped.x,
          y: snapped.y,
          z: chosenSf.topZ,
          h: chosenSf.deckHeightMm || 110,
          rotDeg: snapped.rotDeg,
          deckPos: chosenSf.deckPos,
          upperDeck: chosenSf.deckPos === 'upper',
          supportPartId: p.id
        };
        const blocked = Boolean(findBlocker(testCand, excludeSet, p.id));
        const hostBonus = isOrigHost ? 400_000 : 0;
        const rank = (blocked ? 0 : 2_000_000) + hostBonus + (overUpper ? 50_000 : 10_000) - Math.abs(useLz) * 10;
        if (rank > bestRank) {
          bestRank = rank;
          best = {
            support: p,
            surface: chosenSf,
            topZ: chosenSf.topZ,
            x: snapped.x,
            y: snapped.y,
            rotDeg: snapped.rotDeg,
            guides: snapped.guides || [],
            snapped: true,
            isMultiTier: true
          };
        }
        continue;
      }

      if (sf.kind === 'trough' || sf.kind === 'shelf' || sf.kind === 'mat_shelf') {
        if (lx < sf.lxMin || lx > sf.lxMax || lz < sf.lzMin || lz > sf.lzMax) continue;
        const snapped = computeSnappedPlacementOnSurface(cand, p, sf, lx, lz, probeX, probeY, altBypass, excludeSet);
        const testCand = { ...cand, x: snapped.x, y: snapped.y, z: sf.topZ, rotDeg: snapped.rotDeg, supportPartId: p.id };
        const blocked = Boolean(findBlocker(testCand, excludeSet, p.id));
        const latDist = Math.abs(lz - sf.centerLz);
        const rank = (blocked ? 0 : 1_000_000) + (rHit ? (50_000 - rHit.rayDistM * 1000) : sf.topZ * 10) - latDist * 2.5;
        if (rank > bestRank) {
          bestRank = rank;
          best = {
            support: p,
            surface: sf,
            topZ: sf.topZ,
            x: snapped.x,
            y: snapped.y,
            rotDeg: snapped.rotDeg,
            guides: snapped.guides || [],
            snapped: Boolean(snapped.snapped),
            isMultiTier: false
          };
        }
        continue;
      }

      if (sf.kind === 'stair_landing') {
        if (!isStairPart(cand)) continue;
        if (collectSupportAncestors(p.id).has(cand.id)) continue;
        const landW = partLocalToWorld2D(p, sf.landingCenterLx, sf.landingCenterLz);
        const snapRad = Math.max(1200, Math.max(sf.lengthMm || 750, sf.widthMm || 1200) * 1.15);
        const dProbe = Math.hypot(probeX - landW.x, probeY - landW.y);
        const dFallback = Math.hypot(fallbackX - landW.x, fallbackY - landW.y);
        if (Math.min(dProbe, dFallback) > snapRad) continue;
        const mCand = getStairGeometryMetrics(cand);
        const candRot = Number(cand.rotDeg) || 0;
        const radC = degToRad(candRot);
        const cc = Math.cos(radC);
        const cs = Math.sin(radC);
        const entryOffX = mCand.entryLocal.lx * cc - mCand.entryLocal.lz * cs;
        const entryOffY = mCand.entryLocal.lx * cs + mCand.entryLocal.lz * cc;
        const edgeOff = Math.max(180, Math.min(sf.lengthMm || 750, sf.widthMm || 1200) * 0.32);
        let latShiftX = 0;
        let latShiftY = 0;
        const relDeg = ((((candRot - (Number(p.rotDeg) || 0)) % 360) + 540) % 360) - 180;
        if (p.shape === 'stairs' && cand.shape === 'stairs' && Math.abs(Math.abs(relDeg) - 180) <= 20) {
          // Quay 180° chữ U: đẩy ngang sang bên cạnh theo hướng con trỏ để không chồng lan can
          const sideSign = lz >= 0 ? 1 : -1;
          const latMm = ((Number(p.w) || 1200) * 0.5 + (Number(cand.w) || 1200) * 0.5 + 80) * sideSign;
          const radP = degToRad(Number(p.rotDeg) || 0);
          latShiftX = -Math.sin(radP) * latMm;
          latShiftY = Math.cos(radP) * latMm;
        }
        const snapX = Math.round(landW.x + cc * edgeOff + latShiftX - entryOffX);
        const snapY = Math.round(landW.y + cs * edgeOff + latShiftY - entryOffY);
        const rank = 3_500_000 - Math.min(dProbe, dFallback) * 5;
        if (rank > bestRank) {
          bestRank = rank;
          best = {
            support: p,
            surface: sf,
            topZ: sf.topZ,
            x: snapX,
            y: snapY,
            rotDeg: candRot,
            guides: [],
            snapped: true,
            isMultiTier: false
          };
        }
        continue;
      }

      if (sf.kind === 'seat') {
        const seatCenterDist = Math.hypot(probeX - p.x, probeY - p.y);
        const floorCenterDist = Math.hypot(fallbackX - p.x, fallbackY - p.y);
        if (Math.min(seatCenterDist, floorCenterDist) > 380) continue;
        // Không ngồi đè lên ghế đã có OP khác ngồi
        const occupiedByOther = (store.factory.parts || []).some(
          o => o.id !== cand.id && !excludeSet.has(o.id) && o.seatPartId === p.id
        );
        if (occupiedByOther) continue;
        const snapped = computeSnappedPlacementOnSurface(cand, p, sf, lx, lz, probeX, probeY, altBypass, excludeSet);
        const rank = 4_000_000 - Math.min(seatCenterDist, floorCenterDist) * 10;
        if (rank > bestRank) {
          bestRank = rank;
          best = {
            support: p,
            surface: sf,
            topZ: sf.topZ,
            x: snapped.x,
            y: snapped.y,
            rotDeg: snapped.rotDeg,
            guides: [],
            snapped: true,
            isMultiTier: false
          };
        }
        continue;
      }

      if (sf.kind !== 'rack_tier' && (cand.l > p.l * 1.35 || cand.w > p.w * 1.35)) continue;

      const padX = sf.kind === 'rack_tier' ? 15 : Math.min(120, (cand.l || 300) * 0.22);
      const padZ = sf.kind === 'rack_tier' ? 15 : Math.min(110, (cand.w || 300) * 0.22);
      const inElevatedPlane = (
        lx >= sf.lxMin - padX &&
        lx <= sf.lxMax + padX &&
        lz >= sf.lzMin - padZ &&
        lz <= sf.lzMax + padZ
      );

      if (rHit) {
        if (!inElevatedPlane) continue;
      } else if (!inElevatedPlane && !polysOverlap(fpCandFloor, footprint(p, 10))) {
        continue;
      }
      if (sf.kind === 'rack_tier') hitRackTierOnP = true;

      const snapped = computeSnappedPlacementOnSurface(cand, p, sf, lx, lz, probeX, probeY, altBypass, excludeSet);
      const testCand = { ...cand, x: snapped.x, y: snapped.y, z: sf.topZ, rotDeg: snapped.rotDeg, supportPartId: p.id };
      const blocked = Boolean(findBlocker(testCand, excludeSet, p.id));

      // Ưu tiên tuyệt đối tầng còn trống (!blocked); giữa các mặt phẳng mà tia 3D cắt qua, chọn mặt phẳng gần camera nhất (mặt kệ người dùng đang chỉ con trỏ trực tiếp vào!)
      let rank = blocked ? 0 : 1_000_000;
      if (rHit) {
        rank += 50_000 - rHit.rayDistM * 1000 + (sf.kind === 'stack_top' ? 35 : 0);
      } else {
        rank += sf.topZ * 10 + (sf.kind === 'stack_top' ? 50 : 0);
      }

      if (rank > bestRank) {
        bestRank = rank;
        best = {
          support: p,
          surface: sf,
          topZ: sf.topZ,
          x: snapped.x,
          y: snapped.y,
          rotDeg: snapped.rotDeg,
          guides: snapped.guides || [],
          snapped: Boolean(snapped.snapped),
          isMultiTier: isMultiTierHost || Boolean(getMultiTierHostInfo(p))
        };
      }
    }

    // Dự phòng thông minh cho KỆ KHO CAO 3-4 TẦNG (VD: STR_PALLET_RACK_01 3.8m):
    // Khi rê chuột vào chân / mặt đứng kệ khiến tia 3D nghiêng không cắt trực tiếp mặt cao tầng trên -> tự động bắt vào tầng trống đầu tiên (Tầng 1 -> 2 -> 3 -> 4)!
    if (isMultiTierHost && !hitRackTierOnP) {
      const floorLoc = worldToPartLocal2D(p, fallbackX, fallbackY);
      if (Math.abs(floorLoc.lx) <= p.l * 0.56 && Math.abs(floorLoc.lz) <= p.w * 0.56) {
        const sortedTiers = [...validRackTiers].sort((a, b) => a.topZ - b.topZ);
        let pickedTier = null;
        let pickedSnapped = null;
        let pickedBlocked = true;
        for (const tSf of sortedTiers) {
          const sn = computeSnappedPlacementOnSurface(cand, p, tSf, floorLoc.lx, floorLoc.lz, fallbackX, fallbackY, altBypass, excludeSet);
          const testCand = { ...cand, x: sn.x, y: sn.y, z: tSf.topZ, rotDeg: sn.rotDeg, supportPartId: p.id };
          const blk = Boolean(findBlocker(testCand, excludeSet, p.id));
          if (!blk) {
            pickedTier = tSf;
            pickedSnapped = sn;
            pickedBlocked = false;
            break;
          }
          if (!pickedTier) {
            pickedTier = tSf;
            pickedSnapped = sn;
          }
        }
        if (pickedTier && pickedSnapped) {
          const rank = (pickedBlocked ? 0 : 950_000) + 1000 - pickedTier.topZ * 0.05;
          if (rank > bestRank) {
            bestRank = rank;
            best = {
              support: p,
              surface: pickedTier,
              topZ: pickedTier.topZ,
              x: pickedSnapped.x,
              y: pickedSnapped.y,
              rotDeg: pickedSnapped.rotDeg,
              guides: pickedSnapped.guides || [],
              snapped: Boolean(pickedSnapped.snapped),
              isMultiTier: true
            };
          }
        }
      }
    }
  }

  // Hỗ trợ đặt vế cầu thang tiếp theo trực tiếp lên bất kỳ vị trí nào của sàn hành lang / chiếu nghỉ lửng (slab.z > 350mm)
  if (isStairPart(cand)) {
    const lvId = cand.levelId || store.activeLevelId || 'lv-1';
    for (const sl of store.factory?.slabs || []) {
      if (!sl || (sl.levelId || 'lv-1') !== lvId) continue;
      const szMm = Number(sl.z) || 0;
      if (szMm <= 350) continue;
      const rHit = intersectRayAtElevMm(ray, visLevelElevMm + szMm);
      const px = rHit ? rHit.x : fallbackX;
      const py = rHit ? rHit.y : fallbackY;
      if (!pointInSlab2D(px, py, sl, 0)) continue;
      const rank = 3_400_000 + szMm - (rHit ? rHit.rayDistM * 50 : 0);
      if (rank > bestRank) {
        bestRank = rank;
        best = {
          support: { id: sl.id, name: sl.name || `Hành lang +${fmtM(szMm)}m`, isRaisedSlab: true },
          surface: { kind: 'raised_slab', label: `Hành lang (+${fmtM(szMm)}m)`, topZ: szMm },
          topZ: szMm,
          x: altBypass ? Math.round(px) : snapToGrid(px, 250),
          y: altBypass ? Math.round(py) : snapToGrid(py, 250),
          rotDeg: Number(cand.rotDeg) || 0,
          guides: [],
          snapped: true,
          isMultiTier: false
        };
      }
    }
  }
  return best;
}

function collectSupportAncestors(supportPartId) {
  const ids = new Set();
  let curId = supportPartId;
  let guard = 0;
  while (curId && !ids.has(curId) && guard < 12) {
    ids.add(curId);
    const sup = store.factory.parts.find(x => x.id === curId);
    curId = sup?.supportPartId || null;
    guard += 1;
  }
  return ids;
}

function findBlocker(cand, excludeSet = new Set(), supportPartId = null) {
  const candReturn = cand.assetId === 'CNV_JIG_RETURN_01' || Boolean(cand.traits?.is_return_conveyor);
  if (candReturn) return null; // Băng tải hồi Jig dưới gầm đi xuyên giữa các cặp chân băng tải chính
  const candAuxDeck = cand.deckPos === 'upper' || cand.deckPos === 'lower' || Boolean(cand.upperDeck);
  const supportChain = collectSupportAncestors(supportPartId || cand.supportPartId || null);
  const shrinkA = isContainerCapablePart(cand) ? 36 : 30;
  const fpA = footprint(cand, shrinkA);
  const rA = Math.hypot(cand.l, cand.w) / 2;

  for (const p of store.factory.parts) {
    if (excludeSet.has(p.id) || supportChain.has(p.id)) continue;
    if ((p.levelId || 'lv-1') !== (cand.levelId || 'lv-1')) continue;
    if (store.getPartDisplayState(p) === 'hidden') continue;
    if (p.assetId === 'CNV_JIG_RETURN_01' || Boolean(p.traits?.is_return_conveyor)) continue;
    // Băng tải phụ Trên (+11cm) / Dưới (-11cm) đi gọn ngay trên hoặc ngay dưới mặt băng tải chính (kể cả bắc cầu ngang 90° qua 2 chuyền song song!)
    const pAuxDeck = p.deckPos === 'upper' || p.deckPos === 'lower' || Boolean(p.upperDeck);
    if ((candAuxDeck && isStraightConveyorPart(p) && !pAuxDeck) || (pAuxDeck && isStraightConveyorPart(cand) && !candAuxDeck)) continue;
    // Nếu p là vật nhỏ đang đặt trên mặt bàn/thái bản/rãnh của chính cand (khi kéo/xoay cand), bỏ qua!
    if (p.supportPartId && (p.supportPartId === cand.id || excludeSet.has(p.supportPartId))) continue;
    // Nếu đang trong phiên mô phỏng mà thùng/pallet p đã được xe kéo đi hoặc OP Packing bê sang chỗ khác -> lấy tọa độ thực tế hiện tại!
    let effP = p;
    if (typeof simEngine !== 'undefined' && simEngine.simTime > 0) {
      const liveCnt = simEngine.containers?.get(p.id);
      if (liveCnt && (liveCnt.movedAway || liveCnt.carriedByAgvId || liveCnt.carriedByOpId || liveCnt.placedByPacker)) {
        const lvMm = store.getLevelElevationMm(p.levelId || 'lv-1');
        effP = {
          ...p,
          x: Math.round(liveCnt.curWorldPosM.x * 1000),
          y: Math.round(liveCnt.curWorldPosM.z * 1000),
          z: Math.max(0, Math.round(liveCnt.curWorldPosM.y * 1000 - lvMm))
        };
      }
    }
    if (!verticalRangesOverlap(cand, effP)) continue;

    // Cho phép Nhân sự OP ngồi trực tiếp lên Ghế ESD / Ghế xoay (và cho phép trượt ghế xuống dưới chân OP) mà không báo va chạm!
    if ((isOperatorPart(cand) && isChairPart(effP)) || (isChairPart(cand) && isOperatorPart(effP))) continue;

    // Cho phép các thiết bị có cổng nối (Băng tải <-> Máy, Máy <-> Máy, Băng tải <-> Băng tải thẳng hoặc vuông góc 90°)
    // áp sát mép cổng nối mà không báo va chạm giả!
    if (cand.hasInOutPorts && effP.hasInOutPorts) {
      const centerDist = Math.hypot(effP.x - cand.x, effP.y - cand.y);
      const minSpan = Math.min(cand.l, cand.w, effP.l, effP.w) * 0.45;
      if (centerDist >= minSpan) continue;
    }

    // Cho phép máy kiểm tra chui gầm băng tải (VD: MCH_PREFLUX_AOI_01) đặt trùm trực tiếp lên băng tải
    const candStraddle = cand.assetId === 'MCH_PREFLUX_AOI_01' || Boolean(cand.traits?.straddle_conveyor || cand.contract?.traits?.straddle_conveyor);
    const effStraddle = effP.assetId === 'MCH_PREFLUX_AOI_01' || Boolean(effP.traits?.straddle_conveyor || effP.contract?.traits?.straddle_conveyor);
    if ((candStraddle && isAnyConveyorPart(effP)) || (effStraddle && isAnyConveyorPart(cand))) {
      continue;
    }

    // Cho phép lan can / vách ngăn nối góc 90° hoặc đầu-cuối, và cầu thang nối chiếu nghỉ không báo va chạm giả
    if ((isRailingPart(cand) && (isRailingPart(effP) || isStairPart(effP))) ||
        (isPartitionPart(cand) && isPartitionPart(effP)) ||
        (isStairPart(cand) && isRailingPart(effP))) {
      const centerDist = Math.hypot(effP.x - cand.x, effP.y - cand.y);
      if (centerDist >= 350) continue;
    }
    if (isOfficeDeskRowPart(cand) && isOfficeDeskRowPart(effP)) {
      const centerDist = Math.hypot(effP.x - cand.x, effP.y - cand.y);
      if (centerDist >= Math.min(cand.l, effP.l) * 0.85) continue;
    }

    const rB = Math.hypot(effP.l, effP.w) / 2;
    if (Math.hypot(effP.x - cand.x, effP.y - cand.y) > rA + rB) continue;
    const shrinkB = isContainerCapablePart(effP) ? 36 : 30;
    if (polysOverlap(fpA, footprint(effP, shrinkB))) return p;
  }
  return null;
}

function snapToNearestWall(x, y, partWidthMm, levelId, isOpening = false, maxSnapDist = 1500, opts = {}) {
  const halfLenMm = Math.max(0, Number(opts.halfLenMm) || 0);
  const stepMm = Number.isFinite(opts.stepMm) ? opts.stepMm : 50;
  const altFree = Boolean(opts.altFree);
  const lockedWall = opts.lockedWall || null;

  const evalSeg = (path, segIdx, a, b, limitDist) => {
    const wallHalf = (path.width || 200) * 0.5;
    const proj = projectPointOntoWallSegmentMm(x, y, a, b, isOpening ? halfLenMm : 0, stepMm, altFree);
    if (!proj || proj.distToWall >= limitDist) return null;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len, ny = dx / len;
    if ((x - proj.x) * nx + (y - proj.y) * ny < 0) { nx = -nx; ny = -ny; }
    const offset = isOpening ? 0 : (wallHalf + partWidthMm * 0.5 + 10);
    return {
      x: Math.round(proj.x + nx * offset),
      y: Math.round(proj.y + ny * offset),
      rotDeg: proj.rotDeg,
      distToWall: proj.distToWall,
      distFromAMm: proj.distFromAMm,
      distFromBMm: proj.distFromBMm,
      segLenMm: proj.segLenMm,
      wallRef: { pathId: path.id, segIdx, a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } }
    };
  };

  // Giữ khóa trượt ngang mượt dọc đúng bức tường đang gắn cửa sổ/cửa đi (tránh nhảy sang tường vuông góc ở góc nhìn nghiêng)
  if (isOpening && lockedWall) {
    const hostPath = (store.factory.paths || []).find(
      p => p && p.id === lockedWall.pathId && p.kind === 'wall' && (p.levelId || 'lv-1') === levelId
    );
    const pts = hostPath?.points;
    if (pts && lockedWall.segIdx >= 0 && lockedWall.segIdx < pts.length - 1) {
      const hitLocked = evalSeg(hostPath, lockedWall.segIdx, pts[lockedWall.segIdx], pts[lockedWall.segIdx + 1], 880);
      if (hitLocked) return hitLocked;
    }
  }

  let best = null;
  let bestDist = maxSnapDist;
  for (const path of store.factory.paths || []) {
    if (path.kind !== 'wall' || !path.points || path.points.length < 2) continue;
    if ((path.levelId || 'lv-1') !== levelId) continue;
    for (let i = 0; i < path.points.length - 1; i++) {
      const hit = evalSeg(path, i, path.points[i], path.points[i + 1], bestDist);
      if (hit) {
        bestDist = hit.distToWall;
        best = hit;
      }
    }
  }
  return best;
}

// ==================== VÙNG & NHÓM THEO VỊ TRÍ ====================
function zoneAt(x, y) {
  return store.factory.zones.find(z => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.d) || null;
}

function lineForZone(zoneId) {
  const active = store.factory.lines.find(l => l.id === store.activeLineId);
  if (active && active.zoneId === zoneId) return active.id;
  const first = store.factory.lines.find(l => l.zoneId === zoneId && l.id !== 'line-struct');
  return first ? first.id : (store.factory.lines[0]?.id || 'line-01');
}

// ==================== BÓNG XEM TRƯỚC (GHOST) ====================
let matOk = null, matBad = null;

function removeGhost() {
  if (st.ghost) {
    scene3d.scene.remove(st.ghost);
    scene3d._disposeSubtreeNonShared?.(st.ghost);
    st.ghost = null;
  }
  scene3d.setAlignmentGuides([]);
  scene3d.requestRender();
}

function isBatchOpTemplate(tpl) {
  return Boolean(tpl && (tpl.isBatchOp || tpl.assetId === BATCH_OP_ASSET_ID));
}

function getBatchOpSettings() {
  const count = Math.max(2, Math.min(30, Math.round(Number(document.getElementById('inpBatchOpCount')?.value) || 4)));
  const role = String(document.getElementById('selBatchOpRole')?.value || 'station');
  const stepM = Math.max(0, Math.min(6, parseFloat(document.getElementById('inpBatchOpStepM')?.value) || 0));
  return { count, role, stepMm: Math.round(stepM * 1000) };
}

function buildBatchOpGhost(count) {
  removeGhost();
  const root = new THREE.Group();
  const n = Math.max(1, Math.min(30, count || 4));
  for (let i = 0; i < n; i++) {
    const unit = new THREE.Group();
    const torso = new THREE.Mesh(scene3d.unitBox, matOk);
    torso.scale.set(0.42, 0.88, 0.28);
    torso.position.set(0, 0.94, 0);
    const head = new THREE.Mesh(scene3d.unitBox, matOk);
    head.scale.set(0.24, 0.24, 0.24);
    head.position.set(0, 1.54, 0);
    const legs = new THREE.Mesh(scene3d.unitBox, matOk);
    legs.scale.set(0.34, 0.50, 0.24);
    legs.position.set(0, 0.25, 0);
    const foot = new THREE.Mesh(scene3d.unitBox, matOk);
    foot.scale.set(0.56, 0.035, 0.44);
    foot.position.set(0, 0.018, 0);
    unit.add(foot, legs, torso, head);
    root.add(unit);
  }
  root.visible = false;
  scene3d.scene.add(root);
  st.ghost = root;
  st.ghostValid = true;
}

function buildGhost(spec) {
  if (isBatchOpTemplate(spec)) {
    buildBatchOpGhost(getBatchOpSettings().count);
    return;
  }
  removeGhost();
  const g = scene3d._createProceduralPart3D({ ...spec, id: '__ghost__', x: 0, y: 0, z: 0, rotDeg: 0 }, 'full', false);
  scene3d.pickables = scene3d.pickables.filter(m => m.userData.partId !== '__ghost__');

  const foot = new THREE.Mesh(scene3d.unitBox, matOk);
  foot.scale.set(spec.l * MM, 0.03, spec.w * MM);
  foot.position.set(0, 0.018, 0);
  g.add(foot);

  g.traverse(o => { if (o.isMesh) o.material = matOk; });
  g.visible = false;
  scene3d.scene.add(g);
  st.ghost = g;
  st.ghostValid = true;
}

function setGhostValid(valid) {
  if (!st.ghost || st.ghostValid === valid) return;
  st.ghostValid = valid;
  const m = valid ? matOk : matBad;
  st.ghost.traverse(o => { if (o.isMesh) o.material = m; });
}

function defaultElevationFor(spec) {
  if (spec.mount === 'ceiling') return spec.elevation ?? spec.z ?? 2800;
  if (spec.mount === 'wall') return spec.elevation ?? spec.z ?? 0;
  return 0;
}

function updateCandidate(clientX, clientY, spec, excludeSet = new Set(), altBypassAlign = false) {
  st.lastPointer = { x: clientX, y: clientY, altKey: Boolean(altBypassAlign) };
  const levelId = (st.mode === 'movePart' && st.moveLevelId) ? st.moveLevelId : store.activeLevelId;
  const grabLevelId = (st.mode === 'movePart' && st.moveGrabLevelId) ? st.moveGrabLevelId : levelId;
  const visLevelElev = store.getLevelElevationMm(levelId);
  const grabVisElev = store.getLevelElevationMm(grabLevelId);
  const isPartVisibleNow = (p) => store.getPartDisplayState(p) !== 'hidden';
  const isMovingSlimAux = Boolean(
    st.mode === 'movePart' &&
    isStraightConveyorPart(spec) &&
    (st.moveOrigDeckPos === 'upper' || st.moveOrigDeckPos === 'lower' || spec.deckPos === 'upper' || spec.deckPos === 'lower' || spec.upperDeck)
  );
  let gpRaw = groundPointAt(clientX, clientY);
  const liveRayNow = scene3d.raycaster?.ray || null;
  if (liveRayNow && grabLevelId !== store.activeLevelId) {
    const planeHit = intersectRayAtElevMm(liveRayNow, grabVisElev);
    if (planeHit) gpRaw = planeHit;
  }
  let gp = gpRaw;
  if (isMovingSlimAux && liveRayNow) {
    const auxElev = visLevelElev + (spec.z || (st.moveOrigDeckPos === 'lower' ? 580 : 800));
    const elevHit = intersectRayAtElevMm(liveRayNow, auxElev);
    if (elevHit) {
      const off = st.moveGrabOffset || { dx: 0, dy: 0 };
      gp = { x: elevHit.x + off.dx, y: elevHit.y + off.dy };
    }
  } else if (st.mode === 'movePart' && st.moveGrabOffset && gp && (st.moveGrabOffset.dx || st.moveGrabOffset.dy)) {
    gp = { x: gp.x + st.moveGrabOffset.dx, y: gp.y + st.moveGrabOffset.dy };
  }
  if (!gp || !st.ghost) {
    if (st.ghost) st.ghost.visible = false;
    st.candidate = null;
    st.batchPlan = null;
    scene3d.setAlignmentGuides([]);
    clearCadDimensions();
    return;
  }

  // Chế độ rải hàng loạt Nhiều OP (OPR_BATCH_MULTI_01): tính tự căn đều dọc chuỗi băng tải
  if (isBatchOpTemplate(spec)) {
    const cfg = getBatchOpSettings();
    if (st.ghost.children.length !== cfg.count) {
      buildBatchOpGhost(cfg.count);
    }
    const plan = computeBatchOpPlacements(
      { x: gp.x, y: gp.y },
      cfg.count,
      cfg.stepMm,
      store.factory.parts || [],
      store.factory.floorMarkings || [],
      { levelId, opRole: cfg.role, ghostRotDeg: st.ghostRot, isPartVisible: isPartVisibleNow }
    );
    st.batchPlan = plan;
    st.ghost.position.set(0, 0, 0);
    st.ghost.rotation.set(0, 0, 0);
    let validCount = 0;
    for (let i = 0; i < st.ghost.children.length; i++) {
      const unit = st.ghost.children[i];
      const pl = plan.placements[i];
      if (!pl) {
        unit.visible = false;
        continue;
      }
      unit.visible = true;
      unit.position.set(pl.x * MM, visLevelElev * MM, pl.y * MM);
      unit.rotation.y = -degToRad(pl.rotDeg);
      const uMat = pl.blocked ? matBad : matOk;
      unit.traverse(o => { if (o.isMesh) o.material = uMat; });
      if (!pl.blocked) validCount += 1;
    }
    st.ghost.visible = true;
    st.candidate = { isBatchOp: true, x: Math.round(gp.x), y: Math.round(gp.y), z: 0, rotDeg: st.ghostRot };
    st.blockedBy = validCount === 0 ? { name: 'Vị trí đã kín' } : null;
    scene3d.setAlignmentGuides([]);
    const codes = plan.placements.filter(p => !p.blocked).map(p => p.stationCode);
    const codeRange = codes.length >= 2 ? `${codes[0]}→${codes[codes.length - 1]}` : (codes[0] || '');
    const taktTxt = plan.taktSec ? ` · Takt ${plan.taktSec}s` : '';
    const snapTxt = plan.conveyorId ? `dọc băng tải (${(plan.spacingMm / 1000).toFixed(2)}m)` : `hàng ngang (${(plan.spacingMm / 1000).toFixed(2)}m)`;
    if (validCount === 0) {
      hint('Vị trí rải Nhiều OP đang vướng thiết bị khác — di chuột sang đoạn trống', true);
    } else {
      hint(`👥 Rải ${validCount}/${cfg.count} OP (${codeRange}) ${snapTxt}${taktTxt} — Click đặt • R xoay • Esc hủy`);
    }
    scene3d.requestRender();
    return;
  }

  let elevZ = isMovingSlimAux
    ? (spec.z || (st.moveOrigDeckPos === 'lower' ? 580 : 800))
    : (st.mode === 'movePart' && !spec.supportPartId && Number(spec.z) > 0)
      ? Number(spec.z)
      : defaultElevationFor(spec);

  const cand = {
    ...spec,
    id: st.movingId || '__cand__',
    levelId,
    x: altBypassAlign ? Math.round(gp.x) : snapToGrid(gp.x, GRID_STEP),
    y: altBypassAlign ? Math.round(gp.y) : snapToGrid(gp.y, GRID_STEP),
    z: elevZ,
    rotDeg: st.ghostRot,
    ...(isMovingSlimAux ? {
      deckPos: st.moveOrigDeckPos || spec.deckPos || 'upper',
      upperDeck: (st.moveOrigDeckPos || spec.deckPos || 'upper') === 'upper',
      supportPartId: st.moveOrigHostId || spec.supportPartId || null
    } : {})
  };

  let snapNote = '';
  let activeGuides = [];
  let wallSlideSnap = null;
  const isDoorOrWin = ['door', 'roller_door', 'window'].includes(spec.shape);

  if ((spec.mount === 'wall' || isDoorOrWin) && !(isDoorOrWin && altBypassAlign)) {
    const wSnap = snapToNearestWall(gp.x, gp.y, spec.w, levelId, isDoorOrWin, 1500, {
      halfLenMm: (spec.l || 1200) * 0.5,
      stepMm: 50,
      altFree: altBypassAlign,
      lockedWall: isDoorOrWin ? st.moveHostWall : null
    });
    if (wSnap) {
      cand.x = wSnap.x;
      cand.y = wSnap.y;
      cand.rotDeg = wSnap.rotDeg;
      if (isDoorOrWin) {
        st.moveHostWall = wSnap.wallRef || null;
        wallSlideSnap = wSnap;
        snapNote = `${t('win_wall_dist')}: ${fmtM(wSnap.distFromAMm)}m / ${fmtM(wSnap.distFromBMm)}m · ${t('win_slide_hint')}`;
      } else {
        snapNote = '🧱 Đã áp sát mặt tường';
      }
    } else if (isDoorOrWin) {
      st.moveHostWall = null;
    }
  } else if (isDoorOrWin && altBypassAlign) {
    st.moveHostWall = null;
  } else {
    // 1. Nam châm nối cổng băng tải / máy (KHÔNG hít vào cổng sàn khi đang trượt băng phụ Trên/Dưới!)
    let portSnapped = false;
    let archSnapped = false;
    let supportPartId = null;
    if (cand.hasInOutPorts && !altBypassAlign && !isMovingSlimAux) {
      const mag = findMagneticPortSnap(cand, store.factory.parts, excludeSet, 900, { isPartVisible: isPartVisibleNow });
      if (mag) {
        cand.x = mag.x;
        cand.y = mag.y;
        cand.rotDeg = mag.rotDeg;
        portSnapped = true;
        snapNote = String(mag.snapKind || '').startsWith('perp90')
          ? '🧲 Đã khớp băng tải vuông góc 90° (Đổi hướng dòng)'
          : '🧲 Đã hít khớp nối đầu-cuối';
      }
    }

    // 1b. Nam châm kiến trúc: Cầu thang (nối chiếu nghỉ / hành lang), Lan can (mép sàn / góc 90°), Vách ngăn & Cụm bàn văn phòng
    if (!portSnapped && !altBypassAlign && !isMovingSlimAux &&
        (isStairPart(cand) || isRailingPart(cand) || isPartitionPart(cand) || isOfficeDeskRowPart(cand))) {
      const lvH = Math.max(1200, Number(store.getActiveLevel()?.height) || 3600);
      const archMag = findArchitecturalMagneticSnap(
        cand,
        store.factory.parts,
        store.factory.slabs || [],
        excludeSet,
        850,
        { isPartVisible: isPartVisibleNow, levelHeightMm: lvH }
      );
      if (archMag) {
        cand.x = archMag.x;
        cand.y = archMag.y;
        if (Number.isFinite(archMag.z)) cand.z = Math.round(archMag.z);
        if (Number.isFinite(archMag.rotDeg)) cand.rotDeg = archMag.rotDeg;
        if (Number.isFinite(archMag.h) && archMag.h >= 600) cand.h = Math.round(archMag.h);
        if (Array.isArray(archMag.guides)) activeGuides = archMag.guides;
        archSnapped = true;
        snapNote = isStairPart(cand)
          ? `🧲 ${t('snap_stair_mag')} (+${fmtM(cand.z)}m)`
          : isRailingPart(cand)
            ? `🧲 ${t('snap_rail_edge')} (+${fmtM(cand.z)}m)`
            : isPartitionPart(cand)
              ? `🧲 ${t('snap_part_chain')} (+${fmtM(cand.z)}m)`
              : `🧲 ${t('snap_office_row')}`;
      }
    }

    // 2. Đặt lên Bề mặt đỡ (Rãnh 10cm, Thái bản, Mặt bàn, Tầng 1/2/3/4 Kệ kho & Xe đẩy, Pallet, Ghế OP, Băng tải phụ Trên/Dưới!)
    const liveRay = scene3d.raycaster?.ray || null;
    const allowStackCheck = !(portSnapped && isAnyConveyorPart(cand)) &&
      !(archSnapped && (isStairPart(cand) || isRailingPart(cand) || isPartitionPart(cand)));
    const stackHit = allowStackCheck
      ? findStackingSupport(cand, excludeSet, gp, altBypassAlign, liveRay, visLevelElev, st.preferredTierIndex)
      : null;
    if (stackHit) {
      cand.z = stackHit.topZ;
      cand.x = stackHit.x;
      cand.y = stackHit.y;
      cand.rotDeg = stackHit.rotDeg;
      if (stackHit.surface?.kind === 'seat') {
        cand.seatPartId = stackHit.support.id;
        cand.seated = true;
        cand.supportPartId = null;
        supportPartId = null;
        activeGuides = [];
        snapNote = `🪑 Ngồi lên ${stackHit.surface.label}`;
      } else if (stackHit.surface?.kind === 'aux_conveyor_deck') {
        supportPartId = stackHit.support.id;
        cand.supportPartId = supportPartId;
        cand.deckPos = stackHit.surface.deckPos || 'upper';
        cand.upperDeck = cand.deckPos === 'upper';
        cand.h = stackHit.surface.deckHeightMm || 110;
        activeGuides = Array.isArray(stackHit.guides) ? stackHit.guides : [];
        const deckTxt = cand.deckPos === 'lower' ? 'DƯỚI (-11cm · 0.69m)' : 'TRÊN (+11cm · 0.91m)';
        snapNote = `↔ Trượt dọc băng gốc · ${deckTxt} • R: Xoay 90° • T: Đổi Trên/Dưới`;
      } else if (stackHit.surface?.kind === 'stair_landing' || stackHit.surface?.kind === 'raised_slab') {
        const isSlabSup = stackHit.surface.kind === 'raised_slab';
        supportPartId = isSlabSup ? null : stackHit.support.id;
        cand.supportPartId = supportPartId;
        const lvH = Math.max(1200, Number(store.getActiveLevel()?.height) || 3600);
        const remH = lvH - cand.z;
        if (remH >= 600 && (cand.h > remH + 50 || (cand.preserveHeight && remH <= 2600))) {
          cand.h = Math.round(remH);
        }
        activeGuides = [];
        snapNote = isSlabSup
          ? `🪜 Đặt trên ${stackHit.support.name} (+${fmtM(cand.z)}m) • Phím R: xoay 90°/180°`
          : `🪜 Nối chiếu nghỉ ${stackHit.support.name} (+${fmtM(cand.z)}m) • Phím R: xoay 90°/180°`;
      } else {
        supportPartId = stackHit.support.id;
        cand.supportPartId = supportPartId;
        activeGuides = Array.isArray(stackHit.guides) ? stackHit.guides : [];
        const sfLabel = stackHit.surface?.label || stackHit.support.name;
        const tierTip = stackHit.isMultiTier ? ' • Phím T: đổi tầng' : '';
        const alignTip = stackHit.snapped ? ' • Đã hít thẳng hàng với thùng/kệ' : '';
        snapNote = `📦 Đặt lên ${sfLabel} (Cao độ +${fmtM(cand.z)}m)${tierTip}${alignTip}`;
      }
    } else if (!portSnapped && !archSnapped && store.smartAlign && !altBypassAlign) {
      if (isMovingSlimAux) {
        // Giữ nguyên cao độ Trên/Dưới nếu người dùng kéo sang khoảng trống giữa 2 chuyền (chỉ về sàn khi chọn "Sàn 0.8m" trong bảng!)
        cand.deckPos = st.moveOrigDeckPos || spec.deckPos || 'upper';
        cand.upperDeck = cand.deckPos === 'upper';
        cand.h = 110;
        cand.z = cand.deckPos === 'lower' ? 580 : 800;
        cand.supportPartId = null;
      } else if (isStraightConveyorPart(cand) && (cand.upperDeck || cand.deckPos === 'upper' || cand.deckPos === 'lower')) {
        cand.upperDeck = false;
        cand.deckPos = 'floor';
        cand.h = spec.origH || 800;
      }
      if (isOperatorPart(cand)) {
        cand.seatPartId = null;
        cand.seated = cand.assetId === 'OPR_OPERATOR_SEATED_01';
      }
      // 3. Tự động căn thẳng hàng & căn đều khoảng cách kiểu PowerPoint / Excel
      const aligned = computeSmartAlignment(cand, store.factory.parts, excludeSet, 300, 20000, { isPartVisible: isPartVisibleNow });
      cand.x = aligned.x;
      cand.y = aligned.y;
      activeGuides = aligned.guides;
      if (activeGuides.length) {
        snapNote = activeGuides.some(g => g.kind === 'spacing')
          ? '📏 Đã căn đều khoảng cách'
          : '📏 Đã gióng thẳng hàng';
      }
    } else {
      if (isStraightConveyorPart(cand) && (cand.upperDeck || cand.deckPos === 'upper' || cand.deckPos === 'lower') && !portSnapped) {
        cand.upperDeck = false;
        cand.deckPos = 'floor';
        cand.h = spec.origH || 800;
      }
      if (isOperatorPart(cand)) {
        cand.seatPartId = null;
        cand.seated = cand.assetId === 'OPR_OPERATOR_SEATED_01';
      }
    }
  }

  // Không vẽ đường gióng căn hàng (chỉ hiện duy nhất đường DIM khoảng cách tới đối tượng gần nhất)
  scene3d.setAlignmentGuides([]);

  const blocker = findBlocker(cand, excludeSet, cand.supportPartId || null);
  st.candidate = {
    x: cand.x,
    y: cand.y,
    z: cand.z,
    h: cand.h,
    rotDeg: cand.rotDeg,
    supportPartId: cand.supportPartId || null,
    deckPos: cand.deckPos || (cand.upperDeck ? 'upper' : 'floor'),
    upperDeck: Boolean(cand.deckPos === 'upper' || cand.upperDeck),
    seatPartId: cand.seatPartId || null,
    seated: Boolean(cand.seated)
  };
  st.blockedBy = blocker;

  st.ghost.visible = true;
  st.ghost.position.set(cand.x * MM, (visLevelElev + cand.z) * MM, cand.y * MM);
  st.ghost.rotation.y = -degToRad(cand.rotDeg);
  setGhostValid(!blocker);

  if (wallSlideSnap?.wallRef) {
    const wr = wallSlideSnap.wallRef;
    const dimElev = visLevelElev + (cand.z || 0) + (cand.h || 1200) * 0.5;
    renderCadDimensions({
      lines: [
        {
          ax: wr.a.x, ay: wr.a.y, bx: cand.x, by: cand.y,
          elevMm: dimElev, offsetMm: 220,
          color: 0x0ea5e9, text: `${fmtM(wallSlideSnap.distFromAMm)} m`
        },
        {
          ax: cand.x, ay: cand.y, bx: wr.b.x, by: wr.b.y,
          elevMm: dimElev, offsetMm: 220,
          color: 0x10b981, text: `${fmtM(wallSlideSnap.distFromBMm)} m`
        }
      ],
      cursorHud: {
        x: clientX,
        y: clientY,
        text: `${t('win_wall_dist')}: ${fmtM(wallSlideSnap.distFromAMm)} m | ${fmtM(wallSlideSnap.distFromBMm)} m`,
        sub: `${t('dim_l')}: ${fmtM(cand.l)} m`
      }
    });
  } else {
    showPartCadDimensions(cand, visLevelElev, excludeSet, {
      color: blocker ? 0xf43f5e : 0x0ea5e9,
      badgeClass: blocker ? 'danger' : ''
    });
  }

  if (blocker) {
    hint(`Bị vướng "${blocker.name}" — dời sang chỗ khác`, true);
  } else if (snapNote) {
    hint(`${snapNote} — thả chuột để đặt`);
  } else {
    hint(st.mode === 'placing'
      ? 'Click để đặt • R: xoay • Giữ Alt: bỏ bắt dính • Esc: dừng'
      : 'Thả chuột để đặt • R: xoay • Giữ Alt: tự do');
  }
  scene3d.requestRender();
}

// ==================== ĐẶT / DI CHUYỂN (KÈM LIÊN KẾT CHA-CON KHI XẾP CHỒNG) ====================
function commitPlacement() {
  if (!st.candidate || !st.tpl) return false;

  // Chốt đặt hàng loạt Nhiều OP (1 lần Undo hoàn tác cả cụm!)
  if (isBatchOpTemplate(st.tpl) && st.batchPlan) {
    const validSlots = (st.batchPlan.placements || []).filter(pl => !pl.blocked);
    if (!validSlots.length) {
      toast('Không có vị trí trống để rải Nhiều OP', true);
      return false;
    }
    const baseOpTpl = store.getAllCatalog().find(it => it.assetId === 'OPR_OPERATOR_01')
      || store.getAllCatalog().find(it => !it.isBatchOp && (it.shape === 'operator' || String(it.assetId || '').startsWith('OPR_')));
    if (!baseOpTpl) {
      toast('Không tìm thấy mẫu công nhân OP tiêu chuẩn', true);
      return false;
    }
    const overridesList = validSlots.map(pl => {
      const z = zoneAt(pl.x, pl.y);
      const zoneId = z ? z.id : store.activeZoneId;
      return {
        x: pl.x,
        y: pl.y,
        z: 0,
        rotDeg: pl.rotDeg,
        levelId: pl.levelId || store.activeLevelId,
        zoneId,
        lineId: lineForZone(zoneId),
        opRole: pl.opRole,
        stationCode: pl.stationCode,
        name: pl.name,
        cycleTimeSec: pl.cycleTimeSec,
        manualCycleTime: false
      };
    });
    const created = store.addPartsBatch(baseOpTpl, overridesList);
    simEngine.rebuildNetwork();
    updateSelToolbar();
    const firstC = created[0]?.stationCode || '';
    const lastC = created[created.length - 1]?.stationCode || '';
    const rangeTxt = created.length > 1 ? `${firstC}→${lastC}` : firstC;
    const taktMsg = st.batchPlan.taktSec ? ` · C.T ${st.batchPlan.taktSec}s theo UPH` : '';
    toast(`👥 Đã rải ${created.length} OP (${rangeTxt})${taktMsg}!`);
    stopPlacing();
    return true;
  }

  if (st.blockedBy) {
    toast(`Không đặt được: vướng "${st.blockedBy.name}"`, true);
    return false;
  }
  const z = zoneAt(st.candidate.x, st.candidate.y);
  const zoneId = z ? z.id : store.activeZoneId;
  // Nếu đặt cầu thang -> tự lấy chiều cao khớp với tầng kế tiếp (hoặc giữ nguyên 1.8m cho đoạn thang gấp khúc / chiều cao đã xếp chồng)
  const extra = {};
  if (isStairPart(st.tpl)) {
    const lv = store.getActiveLevel();
    if (st.candidate.supportPartId || (Number(st.candidate.z) || 0) > 0 || (Number.isFinite(st.candidate.h) && st.candidate.h >= 600 && st.candidate.h !== st.tpl.h)) {
      extra.h = Math.round(st.candidate.h || st.tpl.h || 1800);
    } else if (st.tpl.preserveHeight) {
      extra.h = Math.max(800, Math.round((lv?.height || 3600) * 0.5));
    } else if (lv?.height) {
      extra.h = lv.height;
    }
  }
  if (isOperatorPart(st.tpl)) {
    const code = nextAutoStationCode('A', st.candidate.x, st.candidate.y, store.activeLevelId);
    extra.stationCode = code;
    // Chỉ đặt C.T mặc định nếu chuyền KHÔNG cài UPH mục tiêu (nếu có UPH thì store.addPart tự gán Takt = 3600/UPH!)
    const lIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
    const lHit = lIdx.resolvePointLine(st.candidate.x, st.candidate.y, store.activeLevelId, 120);
    if (!lHit?.taktSec) {
      extra.cycleTimeSec = st.tpl.cycleTimeSec || 2.6;
    }
    extra.name = `OP Trạm ${code}`;
  }
  if (st.candidate.supportPartId) {
    extra.supportPartId = st.candidate.supportPartId;
  }
  if (st.candidate.deckPos === 'upper' || st.candidate.deckPos === 'lower' || st.candidate.upperDeck) {
    extra.deckPos = st.candidate.deckPos || 'upper';
    extra.upperDeck = extra.deckPos === 'upper';
    extra.h = st.candidate.h || 110;
  }
  if (isOperatorPart(st.tpl)) {
    if (st.candidate.seatPartId) {
      extra.seatPartId = st.candidate.seatPartId;
      extra.seated = true;
    } else if (st.candidate.seated) {
      extra.seated = true;
    }
  }

  const createdPart = store.addPart(st.tpl, {
    x: st.candidate.x,
    y: st.candidate.y,
    z: st.candidate.z,
    rotDeg: st.candidate.rotDeg,
    levelId: store.activeLevelId,
    zoneId,
    lineId: lineForZone(zoneId),
    ...extra
  });

  // Nếu vừa đặt GHẾ ngay dưới chân 1 OP đang đứng -> tự động cho OP ngồi gọn lên ghế!
  if (createdPart && isChairPart(createdPart)) {
    const nearOp = (store.factory.parts || []).find(o =>
      isOperatorPart(o) &&
      (o.levelId || 'lv-1') === (createdPart.levelId || 'lv-1') &&
      !o.seatPartId &&
      Math.hypot(o.x - createdPart.x, o.y - createdPart.y) <= 340
    );
    if (nearOp) {
      const hasBack = createdPart.assetId === 'STN_ESD_CHAIR_01' || createdPart.shape === 'chair' || Boolean(createdPart.traits?.seat?.has_backrest);
      store.updatePart(nearOp.id, {
        x: createdPart.x,
        y: createdPart.y,
        z: createdPart.z || 0,
        ...(hasBack ? { rotDeg: createdPart.rotDeg || 0 } : {}),
        seatPartId: createdPart.id,
        seated: true
      }, false);
      toast(`🪑 Đã đặt ${createdPart.name} — ${nearOp.name} tự ngồi lên ghế!`);
      return true;
    }
  }

  toast(extra.seatPartId ? `🪑 ${extra.name || st.tpl.name} đã ngồi lên ghế` : `Đã đặt ${st.tpl.name}`);
  return true;
}

function startPlacing(tpl, sticky) {
  if (workspaceMode !== 'furnish') setWorkspaceMode('furnish');
  if (buildTool) setBuildTool(null);
  st.tpl = tpl;
  st.ghostRot = 0;
  st.preferredTierIndex = null;
  st.batchPlan = null;
  st.mode = sticky ? 'placing' : 'trayDrag';
  buildGhost(tpl);
  document.getElementById('batchOpHud')?.classList.toggle('hidden', !isBatchOpTemplate(tpl));
  document.querySelectorAll('.item-card').forEach(c => c.classList.toggle('picked', c.dataset.tpl === tpl.tplId));
  hideSelToolbar();
}

function stopPlacing() {
  st.mode = 'idle';
  st.tpl = null;
  st.candidate = null;
  st.batchPlan = null;
  st.preferredTierIndex = null;
  st.moveHostWall = null;
  removeGhost();
  clearCadDimensions();
  document.getElementById('batchOpHud')?.classList.add('hidden');
  hint(null);
  document.querySelectorAll('.item-card').forEach(c => c.classList.remove('picked'));
  if (st.avatar) { st.avatar.remove(); st.avatar = null; }
}

['inpBatchOpCount', 'selBatchOpRole', 'inpBatchOpStepM'].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('input', () => {
    if (!isBatchOpTemplate(st.tpl)) return;
    if (st.lastPointer) updateCandidate(st.lastPointer.x, st.lastPointer.y, st.tpl, new Set(), st.lastPointer.altKey);
  });
  el.addEventListener('change', () => {
    if (!isBatchOpTemplate(st.tpl)) return;
    if (st.lastPointer) updateCandidate(st.lastPointer.x, st.lastPointer.y, st.tpl, new Set(), st.lastPointer.altKey);
  });
});
document.getElementById('btnCancelBatchOp')?.addEventListener('click', () => stopPlacing());

function beginMove(part, startClientX = null, startClientY = null, hitVisualLevelId = null) {
  st.mode = 'movePart';
  st.movingId = part.id;
  st.moveOriginPos = { x: part.x, y: part.y };
  st.moveLevelId = part.levelId || store.activeLevelId || 'lv-1';
  st.moveGrabLevelId = hitVisualLevelId || st.moveLevelId;
  st.ghostRot = part.rotDeg || 0;
  st.preferredTierIndex = null;
  st.tpl = part;
  if (['window', 'door', 'roller_door'].includes(part.shape)) {
    const initWall = snapToNearestWall(part.x, part.y, part.w, st.moveLevelId, true, 480, {
      halfLenMm: (part.l || 1200) * 0.5,
      stepMm: 50
    });
    st.moveHostWall = initWall?.wallRef || null;
  } else {
    st.moveHostWall = null;
  }

  // Lưu offset vị trí nắm chuột & băng gốc theo đúng mặt phẳng cao độ tầng của vật thể (tránh nhảy tâm hoặc dịch xuyên tầng khi kéo!)
  const isSlimAux = isStraightConveyorPart(part) && (part.deckPos === 'upper' || part.deckPos === 'lower' || part.upperDeck);
  st.moveOrigDeckPos = isSlimAux ? (part.deckPos || (part.upperDeck ? 'upper' : null)) : null;
  st.moveOrigHostId = isSlimAux ? (part.supportPartId || null) : null;
  st.moveGrabOffset = { dx: 0, dy: 0 };
  if (isSlimAux && startClientX !== null && startClientY !== null) {
    const visElev = store.getLevelElevationMm(st.moveLevelId);
    const auxElev = visElev + (part.z || (st.moveOrigDeckPos === 'lower' ? 580 : 800));
    groundPointAt(startClientX, startClientY); // cập nhật scene3d.raycaster
    const hit = scene3d.raycaster?.ray ? intersectRayAtElevMm(scene3d.raycaster.ray, auxElev) : null;
    if (hit) {
      st.moveGrabOffset = { dx: part.x - hit.x, dy: part.y - hit.y };
    }
  } else if (startClientX !== null && startClientY !== null) {
    const grabVisElev = store.getLevelElevationMm(st.moveGrabLevelId);
    let gpGrab = groundPointAt(startClientX, startClientY);
    if (scene3d.raycaster?.ray && st.moveGrabLevelId !== store.activeLevelId) {
      const planeHit = intersectRayAtElevMm(scene3d.raycaster.ray, grabVisElev);
      if (planeHit) gpGrab = planeHit;
    }
    if (gpGrab) {
      st.moveGrabOffset = { dx: part.x - gpGrab.x, dy: part.y - gpGrab.y };
    }
  }

  const followerMap = new Map();
  const seedParts = store.selectedIds.size > 1 && store.selectedIds.has(part.id)
    ? store.getSelectedParts().filter(x => x.lineId !== 'line-struct' && (x.levelId || 'lv-1') === st.moveLevelId)
    : [part];
  for (const sp of seedParts) {
    if (sp.id !== part.id) followerMap.set(sp.id, sp);
    for (const d of store.getStackedDescendants(sp)) {
      if (d.id !== part.id) followerMap.set(d.id, d);
    }
  }
  st.stackedFollowers = [...followerMap.values()].map(d => ({
    id: d.id,
    dx: d.x - part.x,
    dy: d.y - part.y,
    dz: (d.z || 0) - (part.z || 0)
  }));

  buildGhost(part);
  const hideIds = new Set([part.id, ...st.stackedFollowers.map(f => f.id)]);
  for (const hid of hideIds) {
    const pEnt = scene3d.partGroups?.get(hid);
    if (pEnt?.group) pEnt.group.visible = false;
  }
  for (const grp of scene3d.rootGroup.children) {
    if (hideIds.has(grp.userData.partId)) grp.visible = false;
  }
  hideSelToolbar();
}

function endMove(commit) {
  const id = st.movingId;
  const followers = st.stackedFollowers || [];
  st.stackedFollowers = [];

  if (commit && st.candidate && !st.blockedBy) {
    store.snapshot();
    const part = store.getPart ? store.getPart(id) : store.factory.parts.find(p => p.id === id);
    if (part) {
      const oldRot = part.rotDeg || 0;
      const deltaRad = degToRad((st.candidate.rotDeg || 0) - oldRot);
      const cosD = Math.cos(deltaRad);
      const sinD = Math.sin(deltaRad);

      part.x = st.candidate.x;
      part.y = st.candidate.y;
      part.z = st.candidate.z;
      part.rotDeg = st.candidate.rotDeg;
      const targetMoveLv = (isElevatorPart(part) || (isTrashChutePart(part) && part.targetLevelId))
        ? (part.levelId || 'lv-1')
        : (st.moveLevelId || part.levelId || store.activeLevelId);
      part.levelId = targetMoveLv;
      if (st.candidate.supportPartId) part.supportPartId = st.candidate.supportPartId;
      else delete part.supportPartId;
      if (isStairPart(part) && Number.isFinite(st.candidate.h) && st.candidate.h >= 600) {
        part.h = Math.round(st.candidate.h);
      }
      if (isStraightConveyorPart(part)) {
        if (st.candidate.deckPos === 'upper' || st.candidate.deckPos === 'lower' || st.candidate.upperDeck) {
          part.deckPos = st.candidate.deckPos || 'upper';
          part.upperDeck = part.deckPos === 'upper';
          part.h = st.candidate.h || 110;
        } else if (part.upperDeck || part.deckPos === 'upper' || part.deckPos === 'lower') {
          delete part.upperDeck;
          delete part.deckPos;
          part.h = st.candidate.h || 800;
        }
      }
      if (isOperatorPart(part)) {
        if (st.candidate.seatPartId) {
          part.seatPartId = st.candidate.seatPartId;
          part.seated = true;
        } else {
          delete part.seatPartId;
          part.seated = part.assetId === 'OPR_OPERATOR_SEATED_01';
        }
      } else if (isChairPart(part)) {
        // Nếu kéo ghế trượt ngay dưới chân 1 OP đang đứng -> tự động cho OP ngồi lên ghế!
        const seatedAlready = (store.factory.parts || []).some(o => o.seatPartId === part.id);
        if (!seatedAlready) {
          const nearOp = (store.factory.parts || []).find(o =>
            isOperatorPart(o) &&
            (o.levelId || 'lv-1') === (part.levelId || 'lv-1') &&
            !o.seatPartId &&
            Math.hypot(o.x - part.x, o.y - part.y) <= 340
          );
          if (nearOp) {
            nearOp.x = part.x;
            nearOp.y = part.y;
            nearOp.z = part.z || 0;
            const hasBack = part.assetId === 'STN_ESD_CHAIR_01' || part.shape === 'chair' || Boolean(part.traits?.seat?.has_backrest);
            if (hasBack) nearOp.rotDeg = part.rotDeg || 0;
            nearOp.seatPartId = part.id;
            nearOp.seated = true;
            toast(`🪑 ${nearOp.name} đã ngồi lên ${part.name}`);
          }
        }
      }

      const z = zoneAt(part.x, part.y);
      if (z && part.zoneId !== z.id && part.lineId !== 'line-struct') {
        part.zoneId = z.id;
        part.lineId = lineForZone(z.id);
      }

      const deltaDeg = (st.candidate.rotDeg || 0) - oldRot;
      for (const f of followers) {
        const child = store.getPart ? store.getPart(f.id) : store.factory.parts.find(p => p.id === f.id);
        if (child) {
          const rx = Math.round(f.dx * cosD - f.dy * sinD);
          const ry = Math.round(f.dx * sinD + f.dy * cosD);
          child.x = part.x + rx;
          child.y = part.y + ry;
          child.z = part.z + f.dz;
          if (deltaDeg !== 0 && store.selectedIds.size <= 1) {
            child.rotDeg = (((child.rotDeg || 0) + deltaDeg) % 360 + 360) % 360;
          }
          child.levelId = part.levelId;
        }
      }
    }
    if (!store.selectedIds.has(id) || store.selectedIds.size <= 1) {
      store.selectedIds = new Set([id]);
    }
    store.emit('geometry');
  } else {
    if (commit && st.blockedBy) toast(`Không dời được: vướng "${st.blockedBy.name}"`, true);
    scene3d.syncPartGroupsSpatialVisibility?.();
    store.emit('visibility');
  }
  st.mode = 'idle';
  st.movingId = null;
  st.moveOriginPos = null;
  st.moveLevelId = null;
  st.moveGrabLevelId = null;
  st.tpl = null;
  st.preferredTierIndex = null;
  st.moveGrabOffset = null;
  st.moveOrigHostId = null;
  st.moveOrigDeckPos = null;
  removeGhost();
  clearCadDimensions();
  hint(null);
}

function updateModeSliderThumb() {
  const sw = document.getElementById('modeSwitch');
  const thumb = document.getElementById('modeSliderThumb');
  const active = sw?.querySelector('button.active');
  if (!sw || !thumb || !active) return;
  const swRect = sw.getBoundingClientRect();
  const btnRect = active.getBoundingClientRect();
  if (!btnRect.width) return;
  thumb.style.width = `${btnRect.width}px`;
  thumb.style.transform = `translateX(${btnRect.left - swRect.left - 4}px)`;
}

function updateStudioSliderThumb() {
  const sw = document.getElementById('studioSwitch');
  const thumb = document.getElementById('studioSliderThumb');
  const active = sw?.querySelector('button.active');
  if (!sw || !thumb || !active) return;
  const swRect = sw.getBoundingClientRect();
  const btnRect = active.getBoundingClientRect();
  if (!btnRect.width) return;
  thumb.style.width = `${btnRect.width}px`;
  thumb.style.transform = `translateX(${btnRect.left - swRect.left - 4}px)`;
}

// ==================== CHẾ ĐỘ LÀM VIỆC: THIẾT KẾ (GỘP BỐ TRÍ + MẶT BẰNG) / MÔ PHỎNG ====================
function sync5sSwatchesActive(typeId, containerId = 'fiveSSwatches') {
  document.querySelectorAll(`#${containerId} .fives-swatch-btn`).forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mtype === typeId);
  });
}

function collapseTrayForDrawing() {
  if (pinnedTray) {
    trayCollapsed = true;
    trayEl?.classList.add('collapsed');
    const tog = document.getElementById('btnToggleTray');
    if (tog) tog.innerHTML = `${iconSvg('chevronUp')} <span>${t('expand')}</span>`;
  } else {
    closeTrayContext();
  }
}

function syncLayoutPaneUI() {
  document.querySelectorAll('#layoutNavList .bnav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lcat === activeLayoutCat);
  });
  document.getElementById('layoutFloorPane')?.classList.toggle('hidden', activeLayoutCat !== 'floor');
  document.getElementById('layoutMarkingPane')?.classList.toggle('hidden', activeLayoutCat !== 'marking');

  // Toggles Sàn / Tường (chỉ bật viền sáng để chọn cấu hình, KHÔNG tự bắt đầu vẽ cho tới khi bấm nút Vẽ!)
  const btnFloor = document.getElementById('btnOptDrawFloor');
  const btnWall = document.getElementById('btnOptDrawWall');
  if (btnFloor) {
    btnFloor.classList.toggle('toggle-on', layoutCfg.drawFloor);
    btnFloor.setAttribute('aria-pressed', String(layoutCfg.drawFloor));
  }
  if (btnWall) {
    btnWall.classList.toggle('toggle-on', layoutCfg.drawWall);
    btnWall.setAttribute('aria-pressed', String(layoutCfg.drawWall));
  }
  document.getElementById('layoutFloorOpts')?.classList.toggle('hidden', !layoutCfg.drawFloor);
  document.getElementById('layoutWallOpts')?.classList.toggle('hidden', !layoutCfg.drawWall);
  const btnCopyLowerW = document.getElementById('btnCopyLowerWalls');
  if (btnCopyLowerW) {
    const hasLowerWalls = layoutCfg.drawWall && getLowerFloorWallPathsForLevel(store.activeLevelId).length > 0;
    btnCopyLowerW.classList.toggle('hidden', !hasLowerWalls);
  }
  document.getElementById('btnTypeSlabSize')?.classList.toggle('hidden', !layoutCfg.drawFloor);
  const surfVal = document.getElementById('selFloorSurface')?.value || 'tile';
  document.getElementById('tileSizeWrap')?.classList.toggle('hidden', surfVal !== 'tile');

  const btnStartFloor = document.getElementById('btnStartLayoutDraw');
  if (btnStartFloor) {
    btnStartFloor.disabled = !layoutCfg.drawFloor && !layoutCfg.drawWall;
  }

  // Toggles Vạch 5S / Lối đi Vàng (cũng chọn cấu hình trước, bấm Vẽ mới thu gọn bảng để vẽ!)
  const isZone = layoutCfg.markMode !== 'aisle_5s';
  const btnZone = document.getElementById('btnOptMarkZone');
  const btnAisle = document.getElementById('btnOptMarkAisle');
  if (btnZone) {
    btnZone.classList.toggle('toggle-on', isZone);
    btnZone.setAttribute('aria-pressed', String(isZone));
  }
  if (btnAisle) {
    btnAisle.classList.toggle('toggle-on', !isZone);
    btnAisle.setAttribute('aria-pressed', String(!isZone));
  }
  document.getElementById('layoutZoneOpts')?.classList.toggle('hidden', !isZone);
  document.getElementById('layoutAisleOpts')?.classList.toggle('hidden', isZone);
  document.getElementById('btnType5sSize')?.classList.toggle('hidden', !isZone);

  sync5sSwatchesActive(document.getElementById('sel5sType')?.value || 'yellow_zone', 'fiveSSwatches');
}

function syncBuildBarVisibility() {
  syncLayoutPaneUI();

  const selPath = store.selectedPathId ? (store.factory.paths || []).find(p => p.id === store.selectedPathId) : null;
  const hasSelSlab = Boolean(store.selectedSlabId);
  const hasSelMarking = Boolean(store.selectedMarkingId);
  const hasSelAisle = Boolean(selPath && (selPath.kind === 'aisle_5s' || selPath.kind === 'walkway'));
  const hasSelWall = Boolean(selPath && selPath.kind === 'wall');
  const hasSelStruct = hasSelSlab || hasSelMarking || hasSelAisle || hasSelWall;

  // Thanh gọn báo đang vẽ (chỉ hiện khi bấm Vẽ và bảng Danh mục đã thu gọn)
  const activeDrawTools = new Set(['slab', 'room', 'wall', 'zone_5s', 'aisle_5s']);
  const showDrawPill = workspaceMode === 'furnish' && activeDrawTools.has(buildTool);
  const pillEl = document.getElementById('drawActivePill');
  if (pillEl) {
    pillEl.classList.toggle('hidden', !showDrawPill);
    const lblEl = document.getElementById('lblDrawActiveText');
    if (lblEl && showDrawPill) {
      const keyMap = {
        slab: 'drawing_slab',
        room: 'drawing_room',
        wall: 'drawing_wall',
        zone_5s: 'drawing_zone5s',
        aisle_5s: 'drawing_aisle5s'
      };
      lblEl.textContent = t(keyMap[buildTool] || 'drawing_slab');
    }
  }

  // Popup sửa mặt bằng gọn gần con trỏ — CHỈ HIỆN KHI NHẤP ĐÚP CHUỘT TRÁI VÀO SÀN / TƯỜNG / VẠCH 5S!
  const editPop = document.getElementById('archEditPop');
  const showEditPop = workspaceMode === 'furnish' && buildTool === 'edit_slab' && hasSelStruct;
  if (editPop) {
    const wasHidden = editPop.classList.contains('hidden');
    editPop.classList.toggle('hidden', !showEditPop);
    if (showEditPop) {
      document.getElementById('archEditSlab')?.classList.toggle('hidden', !hasSelSlab);
      document.getElementById('archEditMarking')?.classList.toggle('hidden', !hasSelMarking);
      document.getElementById('archEditAisle')?.classList.toggle('hidden', !hasSelAisle);
      document.getElementById('archEditWall')?.classList.toggle('hidden', !hasSelWall);

      const titleEl = document.getElementById('lblArchEditTitle');
      if (titleEl) {
        if (hasSelSlab) titleEl.textContent = t('edit_slab_title');
        else if (hasSelMarking) titleEl.textContent = t('edit_marking_title');
        else if (hasSelAisle) titleEl.textContent = t('edit_aisle_title');
        else if (hasSelWall) titleEl.textContent = t('edit_wall_title');
      }

      if (wasHidden) {
        const anchor = lastArchEditAnchor || { x: Math.round(window.innerWidth * 0.55), y: Math.round(window.innerHeight * 0.42) };
        popups.placeNearCursor(editPop, anchor.x, anchor.y, { fallbackW: 312, fallbackH: 250 });
      }
      popups.bringToFront('archEdit');
    }
  }
}

function guardNotViewOnlyShare(silent = false) {
  if (store.isViewOnlyShareLocked()) {
    if (!silent) toast(t('share_locked_toast'), true);
    return false;
  }
  return true;
}

function syncShareSessionUI() {
  const sess = store.ephemeralShareSession;
  const locked = store.isViewOnlyShareLocked();
  document.body.classList.toggle('share-view-locked', locked);
  const bar = document.getElementById('shareSessionBar');
  if (!bar) return;
  if (!sess) {
    bar.classList.add('hidden');
    bar.classList.remove('allow-clone', 'has-simbar');
    return;
  }
  const allowClone = sess.mode === 'allow_clone';
  bar.classList.remove('hidden');
  bar.classList.toggle('allow-clone', allowClone);
  bar.classList.toggle('has-simbar', workspaceMode === 'sim');
  const badgeEl = document.getElementById('lblShareBannerBadge');
  if (badgeEl) {
    badgeEl.textContent = t(
      allowClone ? 'share_banner_clone_badge' : 'share_banner_view_badge',
      { code: sess.code }
    );
  }
  const titleEl = document.getElementById('lblShareBannerTitle');
  if (titleEl) {
    titleEl.textContent = sess.title || store.factory?.meta?.name || '—';
  }
  document.getElementById('btnShareCloneLocal')?.classList.toggle('hidden', !allowClone);
}

function setWorkspaceMode(ws) {
  if (store.isViewOnlyShareLocked() && ws !== 'sim' && ws !== 'present') {
    toast(t('share_locked_toast'), true);
    ws = workspaceMode === 'sim' ? 'sim' : 'present';
  }
  const wantBuild = ws === 'build';
  const normalized = ws === 'sim' ? 'sim' : (ws === 'present' ? 'present' : 'furnish');
  const prevMode = workspaceMode;
  if (prevMode === 'present' && normalized === 'present') {
    return;
  }
  if (prevMode === 'present' && normalized !== 'present') {
    exitPresentationMode();
  }
  workspaceMode = normalized;
  if (typeof exitGuideLineMode === 'function' && st.mode === 'drawGuideLine') exitGuideLineMode();
  if (typeof cancelUnderlayInteractiveMode === 'function') cancelUnderlayInteractiveMode();
  if (typeof syncUnderlaysTo3D === 'function') syncUnderlaysTo3D();
  if (typeof syncGuideLinesTo3D === 'function') syncGuideLinesTo3D();
  stage.classList.remove('zen-hud');
  stopPlacing();
  clearBuildDrafts();
  const hadSelection = Boolean(store.selectedIds.size || store.selectedSlabId || store.selectedMarkingId || store.selectedPathId);
  store.selectedIds.clear();
  store.selectedSlabId = null;
  store.selectedMarkingId = null;
  store.selectedPathId = null;

  document.querySelectorAll('#modeSwitch button').forEach(b => {
    b.classList.toggle('active', b.dataset.ws === normalized);
  });
  requestAnimationFrame(updateModeSliderThumb);
  setAnimatedVisibility(document.getElementById('simBar'), normalized === 'sim', { durationMs: 180 });
  syncShareSessionUI();
  if (normalized === 'sim' || normalized === 'present') {
    document.getElementById('tray').classList.add('hidden');
  } else {
    syncTrayModeUI();
  }

  if (normalized === 'furnish' && simEngine.running) {
    simEngine.pause();
  }
  if (hadSelection) {
    store.emit('selection');
  } else {
    updateSelToolbar();
  }

  if (normalized === 'present') {
    if (buildTool) setBuildTool(null);
    scene3d.setArchDrawActive?.(false);
    syncBuildBarVisibility();
    enterPresentationMode();
    return;
  }

  if (normalized === 'sim') {
    if (buildTool) setBuildTool(null);
    scene3d.setArchDrawActive?.(false);
    syncBuildBarVisibility();
    refreshSimLineOptions();
    simEngine.rebuildNetwork();
    updateSimBarUI(simEngine.getMetrics());
    hint(null);
  } else if (wantBuild) {
    activeTab = 'floor';
    renderTray();
    setBuildTool(buildTool || 'slab');
  } else {
    scene3d.setArchDrawActive?.(['slab', 'room', 'wall', 'edit_slab'].includes(buildTool));
    syncBuildBarVisibility();
    hint(null);
  }
}

function setBuildTool(tool) {
  clearBuildDrafts();
  if (tool && tool !== 'select') collapseTrayForDrawing();
  if (!tool || tool === 'select') {
    buildTool = null;
    scene3d.setArchDrawActive?.(false);
    if (store.selectedSlabId || store.selectedMarkingId || store.selectedPathId) {
      store.selectedSlabId = null;
      store.selectedMarkingId = null;
      store.selectedPathId = null;
      store.emit('selection');
    }
    syncBuildBarVisibility();
    hint(null);
    updateSelToolbar();
    return;
  }
  if (workspaceMode !== 'furnish') setWorkspaceMode('furnish');
  stopPlacing();
  store.selectedIds.clear();
  buildTool = tool;
  scene3d.setArchDrawActive?.(['slab', 'room', 'wall', 'edit_slab'].includes(buildTool));
  syncBuildBarVisibility();
  store.emit('selection');
  updateSelToolbar();
  if (tool === 'slab') hint(t('drawing_slab'));
  else if (tool === 'room') hint(t('drawing_room'));
  else if (tool === 'wall') hint(t('drawing_wall'));
  else if (tool === 'aisle_5s') hint(t('drawing_aisle5s'));
  else if (tool === 'zone_5s') hint(t('drawing_zone5s'));
  else if (tool === 'edit_slab') hint(t('editing_arch'));
}

// ==================== AUTOCAD-STYLE LIVE DYNAMIC DIMENSIONS (DIM) ====================
const cadDimLayer = document.getElementById('cadDimLayer');
let _activeCadDimSpec = null;
let _cadDimAutoClearTimer = null;

function _escDim(s) {
  return String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

function clearCadDimensions() {
  if (_cadDimAutoClearTimer) {
    clearTimeout(_cadDimAutoClearTimer);
    _cadDimAutoClearTimer = null;
  }
  _activeCadDimSpec = null;
  if (cadDimLayer) cadDimLayer.innerHTML = '';
  scene3d?.setCadDimLines?.([]);
}

function syncCadDimLabels() {
  if (!cadDimLayer) return;
  const spec = _activeCadDimSpec;
  if (!spec) {
    cadDimLayer.innerHTML = '';
    return;
  }
  let html = '';
  for (const ln of spec.lines || []) {
    if (!ln.text) continue;
    const dx = (ln.bx ?? 0) - (ln.ax ?? 0);
    const dy = (ln.by ?? 0) - (ln.ay ?? 0);
    const len = Math.hypot(dx, dy);
    if (len < 10) continue;
    const nx = -dy / len;
    const ny = dx / len;
    const off = Number(ln.offsetMm || 0);
    const mx = (ln.ax + ln.bx) * 0.5 + nx * off;
    const my = (ln.ay + ln.by) * 0.5 + ny * off;
    const pt = scene3d.projectMmToScreen?.(mx, my, (ln.elevMm || 0) + 60);
    if (!pt || !pt.visible) continue;
    const cls = ln.badgeClass ? ` ${ln.badgeClass}` : '';
    html += `<div class="cad-dim-box${cls}" style="left:${Math.round(pt.x)}px;top:${Math.round(pt.y)}px">${_escDim(ln.text)}</div>`;
  }
  if (spec.areaBadge?.text) {
    const ab = spec.areaBadge;
    const pt = scene3d.projectMmToScreen?.(ab.xMm, ab.yMm, (ab.elevMm || 0) + 65);
    if (pt?.visible) {
      html += `<div class="cad-dim-box area" style="left:${Math.round(pt.x)}px;top:${Math.round(pt.y)}px">${_escDim(ab.text)}</div>`;
    }
  }
  if (spec.pointBadge?.text) {
    const pb = spec.pointBadge;
    const pt = scene3d.projectMmToScreen?.(pb.xMm, pb.yMm, (pb.elevMm || 0) + 65);
    if (pt?.visible) {
      const cls = pb.badgeClass ? ` ${pb.badgeClass}` : '';
      html += `<div class="cad-dim-box${cls}" style="left:${Math.round(pt.x)}px;top:${Math.round(pt.y)}px">${_escDim(pb.text)}</div>`;
    }
  }
  if (spec.cursorHud?.text && Number.isFinite(spec.cursorHud.x) && Number.isFinite(spec.cursorHud.y)) {
    const cx = Math.min(window.innerWidth - 190, Math.max(12, spec.cursorHud.x));
    const cy = Math.min(window.innerHeight - 60, Math.max(46, spec.cursorHud.y));
    const subHtml = spec.cursorHud.sub ? `<small>${_escDim(spec.cursorHud.sub)}</small>` : '';
    html += `<div class="cad-dim-cursor" style="left:${Math.round(cx)}px;top:${Math.round(cy)}px">${_escDim(spec.cursorHud.text)}${subHtml}</div>`;
  }
  cadDimLayer.innerHTML = html;
}

function renderCadDimensions(spec) {
  if (_cadDimAutoClearTimer) {
    clearTimeout(_cadDimAutoClearTimer);
    _cadDimAutoClearTimer = null;
  }
  _activeCadDimSpec = spec || null;
  if (!spec) {
    if (cadDimLayer) cadDimLayer.innerHTML = '';
    scene3d?.setCadDimLines?.([]);
    return;
  }
  scene3d._onCameraMoveDimSync = syncCadDimLabels;
  scene3d?.setCadDimLines?.(spec.lines || []);
  syncCadDimLabels();
  if (spec.autoHideMs > 0) {
    _cadDimAutoClearTimer = setTimeout(() => {
      clearCadDimensions();
    }, spec.autoHideMs);
  }
}

function showRectCadDimensions(xMm, yMm, wMm, dMm, elevMm = 0, accentColor = 0x0ea5e9, badgeClass = '') {
  const off = Math.min(480, Math.max(220, Math.min(wMm, dMm) * 0.08));
  const areaM2 = ((wMm * dMm) / 1e6).toFixed(1);
  renderCadDimensions({
    lines: [
      {
        ax: xMm, ay: yMm + dMm, bx: xMm + wMm, by: yMm + dMm,
        elevMm, offsetMm: off, color: accentColor, badgeClass,
        text: `${t('dim_w')}: ${fmtM(wMm)} m`
      },
      {
        ax: xMm + wMm, ay: yMm, bx: xMm + wMm, by: yMm + dMm,
        elevMm, offsetMm: -off, color: accentColor, badgeClass,
        text: `${t('dim_d')}: ${fmtM(dMm)} m`
      }
    ],
    areaBadge: {
      xMm: xMm + wMm * 0.5,
      yMm: yMm + dMm * 0.5,
      elevMm,
      text: `${fmtM(wMm)} × ${fmtM(dMm)} m · ${areaM2} m²`
    }
  });
}

function _buildPartOBB2D(p) {
  const L = Math.max(50, Number(p.l || 1000));
  const W = Math.max(50, Number(p.w || 800));
  const rad = degToRad(p.rotDeg || 0);
  const ux = Math.cos(rad), uy = Math.sin(rad);
  const vx = -uy, vy = ux;
  const cx = Number(p.x || 0);
  const cy = Number(p.y || 0);
  const hl = L * 0.5, hw = W * 0.5;
  const c0 = { x: cx - hl * ux - hw * vx, y: cy - hl * uy - hw * vy };
  const c1 = { x: cx + hl * ux - hw * vx, y: cy + hl * uy - hw * vy };
  const c2 = { x: cx + hl * ux + hw * vx, y: cy + hl * uy + hw * vy };
  const c3 = { x: cx - hl * ux + hw * vx, y: cy - hl * uy + hw * vy };
  return {
    cx, cy, hl, hw, ux, uy, vx, vy, L, W,
    corners: [c0, c1, c2, c3],
    edges: [
      { p0: c0, p1: c1, tx: ux, ty: uy, nx: -vx, ny: -vy, len: L },
      { p0: c1, p1: c2, tx: vx, ty: vy, nx: ux,  ny: uy,  len: W },
      { p0: c2, p1: c3, tx: -ux, ty: -uy, nx: vx, ny: vy, len: L },
      { p0: c3, p1: c0, tx: -vx, ty: -vy, nx: -ux, ny: -uy, len: W }
    ]
  };
}

function _clampPointToOBB2D(px, py, obb) {
  const dx = px - obb.cx;
  const dy = py - obb.cy;
  const lu = Math.max(-obb.hl, Math.min(obb.hl, dx * obb.ux + dy * obb.uy));
  const lv = Math.max(-obb.hw, Math.min(obb.hw, dx * obb.vx + dy * obb.vy));
  return {
    x: obb.cx + lu * obb.ux + lv * obb.vx,
    y: obb.cy + lu * obb.uy + lv * obb.vy
  };
}

function _closestSegmentBetweenOBBs2D(A, B) {
  const axes = [
    { x: A.ux, y: A.uy },
    { x: A.vx, y: A.vy },
    { x: B.ux, y: B.uy },
    { x: B.vx, y: B.vy }
  ];
  let maxGap = -Infinity;
  let bestAxis = axes[0];
  let bestSign = 1;
  for (const ax of axes) {
    const rA = A.hl * Math.abs(A.ux * ax.x + A.uy * ax.y) + A.hw * Math.abs(A.vx * ax.x + A.vy * ax.y);
    const rB = B.hl * Math.abs(B.ux * ax.x + B.uy * ax.y) + B.hw * Math.abs(B.vx * ax.x + B.vy * ax.y);
    const sep = (B.cx - A.cx) * ax.x + (B.cy - A.cy) * ax.y;
    const gap = Math.abs(sep) - (rA + rB);
    if (gap > maxGap) {
      maxGap = gap;
      bestAxis = ax;
      bestSign = sep >= 0 ? 1 : -1;
    }
  }
  // Overlapping or flush contact (<= 2mm)
  if (maxGap <= 2) {
    const nx = bestAxis.x * bestSign;
    const ny = bestAxis.y * bestSign;
    const rA = A.hl * Math.abs(A.ux * nx + A.uy * ny) + A.hw * Math.abs(A.vx * nx + A.vy * ny);
    const mx = A.cx + nx * rA;
    const my = A.cy + ny * rA;
    return { distMm: 0, ax: mx, ay: my, bx: mx, by: my };
  }

  let bestDist = Infinity;
  let bestAx = A.cx, bestAy = A.cy, bestBx = B.cx, bestBy = B.cy;

  for (const c of A.corners) {
    const q = _clampPointToOBB2D(c.x, c.y, B);
    const d = Math.hypot(q.x - c.x, q.y - c.y);
    if (d < bestDist) {
      bestDist = d;
      bestAx = c.x; bestAy = c.y;
      bestBx = q.x; bestBy = q.y;
    }
  }
  for (const c of B.corners) {
    const p = _clampPointToOBB2D(c.x, c.y, A);
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d < bestDist) {
      bestDist = d;
      bestAx = p.x; bestAy = p.y;
      bestBx = c.x; bestBy = c.y;
    }
  }

  // Refine parallel facing edges so the DIM line bridges dead-center across the shared facing span
  for (const eA of A.edges) {
    for (const eB of B.edges) {
      if (eA.nx * eB.nx + eA.ny * eB.ny > -0.985) continue;
      const perp = (eB.p0.x - eA.p0.x) * eA.nx + (eB.p0.y - eA.p0.y) * eA.ny;
      if (perp < -2 || Math.abs(perp - bestDist) > 14) continue;
      const t0 = (eB.p0.x - eA.p0.x) * eA.tx + (eB.p0.y - eA.p0.y) * eA.ty;
      const t1 = (eB.p1.x - eA.p0.x) * eA.tx + (eB.p1.y - eA.p0.y) * eA.ty;
      const ovLo = Math.max(0, Math.min(t0, t1));
      const ovHi = Math.min(eA.len, Math.max(t0, t1));
      if (ovHi > ovLo + 15) {
        const tMid = (ovLo + ovHi) * 0.5;
        const ax = eA.p0.x + eA.tx * tMid;
        const ay = eA.p0.y + eA.ty * tMid;
        const q = _clampPointToOBB2D(ax + eA.nx * Math.max(0, perp), ay + eA.ny * Math.max(0, perp), B);
        const d = Math.hypot(q.x - ax, q.y - ay);
        if (d <= bestDist + 14) {
          bestDist = d;
          bestAx = ax; bestAy = ay;
          bestBx = q.x; bestBy = q.y;
        }
      }
    }
  }

  return { distMm: Math.max(0, Math.round(bestDist)), ax: bestAx, ay: bestAy, bx: bestBx, by: bestBy };
}

function findNearestPartClearance(partLike, excludeIds = null, maxDistMm = 15000) {
  if (!partLike) return null;
  const lvId = partLike.levelId || store.activeLevelId || 'lv-1';
  const excl = excludeIds instanceof Set ? excludeIds : new Set(Array.isArray(excludeIds) ? excludeIds : []);
  const selfId = partLike.id;
  const supId = partLike.supportPartId || null;
  const obbA = _buildPartOBB2D(partLike);
  const zA0 = Number(partLike.z || 0);
  const zA1 = zA0 + Math.max(50, Number(partLike.h || 800));

  let best = null;
  for (const other of (store.factory.parts || [])) {
    if (!other || other.id === '__ghost__' || other.id === selfId) continue;
    if (excl.has(other.id)) continue;
    if ((other.levelId || 'lv-1') !== lvId) continue;
    if (store.getPartDisplayState(other) === 'hidden') continue;
    // Skip own vertical support parent/child so stacked items measure to adjacent neighbors rather than 0m to the table beneath
    if (supId && other.id === supId) continue;
    if (selfId && other.supportPartId === selfId) continue;
    // If part is elevated on a surface, prefer neighbors at overlapping elevation band
    if (supId) {
      const zB0 = Number(other.z || 0);
      const zB1 = zB0 + Math.max(50, Number(other.h || 800));
      if (zB1 < zA0 - 120 || zB0 > zA1 + 120) continue;
    }

    // Fast radial bounding pre-reject before exact OBB test
    const roughR = obbA.hl + obbA.hw + Math.max(50, Number(other.l || 1000)) + Math.max(50, Number(other.w || 800));
    const centerD = Math.hypot((other.x || 0) - obbA.cx, (other.y || 0) - obbA.cy);
    if (centerD - roughR > maxDistMm) continue;
    if (best && (centerD - roughR) > best.distMm) continue;

    const obbB = _buildPartOBB2D(other);
    const seg = _closestSegmentBetweenOBBs2D(obbA, obbB);
    if (seg.distMm > maxDistMm) continue;
    if (!best || seg.distMm < best.distMm) {
      best = { ...seg, neighbor: other };
    }
  }
  return best;
}

function showPartCadDimensions(partLike, visLevelElevMm, excludeIds = null, opts = {}) {
  if (!partLike) return;
  const nearest = findNearestPartClearance(partLike, excludeIds);
  if (!nearest) {
    clearCadDimensions();
    return;
  }
  const elevMm = visLevelElevMm + Math.max(Number(partLike.z || 0), Number(nearest.neighbor?.z || 0));
  const lineCol = opts.color ?? 0x0ea5e9;
  const badgeCls = opts.badgeClass || '';
  const distText = `${fmtM(nearest.distMm)} m`;

  if (nearest.distMm < 15) {
    renderCadDimensions({
      lines: [],
      pointBadge: {
        xMm: (nearest.ax + nearest.bx) * 0.5,
        yMm: (nearest.ay + nearest.by) * 0.5,
        elevMm,
        badgeClass: badgeCls,
        text: distText
      },
      autoHideMs: opts.autoHideMs || 0
    });
    return;
  }

  renderCadDimensions({
    lines: [
      {
        ax: nearest.ax,
        ay: nearest.ay,
        bx: nearest.bx,
        by: nearest.by,
        elevMm,
        offsetMm: 0,
        color: lineCol,
        badgeClass: badgeCls,
        text: distText
      }
    ],
    autoHideMs: opts.autoHideMs || 0
  });
}

function flashCopyCadDimensions(_srcPart, dstPart) {
  if (!dstPart) return;
  const visElev = store.getLevelElevationMm(dstPart.levelId || store.activeLevelId);
  showPartCadDimensions(
    dstPart,
    visElev,
    new Set([dstPart.id]),
    {
      color: 0x10b981,
      badgeClass: 'copy',
      autoHideMs: 2400
    }
  );
}

function clearBuildDrafts() {
  if (st.rectPreviewMesh) {
    scene3d.scene.remove(st.rectPreviewMesh);
    scene3d._disposeSubtreeNonShared?.(st.rectPreviewMesh);
    st.rectPreviewMesh = null;
  }
  st.rectStart = null;
  st.rectElevZ = 0;
  st.wallPts = [];
  st.wallLengthTyped = '';
  scene3d.setAlignmentGuides([]);
  scene3d.setActiveSnapAnchorHighlight?.(null);
  clearCadDimensions();
}

function _updateRaycasterFromClient(clientX, clientY) {
  if (!scene3d || !scene3d.raycaster || !scene3d.camera || !canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  scene3d.raycaster.setFromCamera({ x: nx, y: ny }, scene3d.camera);
  return scene3d.raycaster.ray || null;
}

function detectLandingElevAtPoint(clientX, clientY, levelId, altBypass = false) {
  if (altBypass) return 0;
  const lvElev = store.getLevelElevationMm(levelId);
  const lvH = Math.max(1200, Number(store.getLevelById?.(levelId)?.height) || 3600);
  const liveRay = _updateRaycasterFromClient(clientX, clientY);
  if (!liveRay) return 0;

  let bestZ = 0;
  let bestDist = Infinity;

  // 1. Bắt dính vào mép sàn hành lang / chiếu nghỉ lửng hiện có (slab.z > 0)
  for (const sl of store.factory?.slabs || []) {
    if (!sl || (sl.levelId || 'lv-1') !== levelId) continue;
    const szMm = Number(sl.z) || 0;
    if (szMm <= 200) continue;
    const hit = intersectRayAtElevMm(liveRay, lvElev + szMm);
    if (!hit) continue;
    const inside = pointInSlab2D(hit.x, hit.y, sl, 0);
    const nearBox = hit.x >= sl.x - 700 && hit.x <= sl.x + sl.w + 700 && hit.y >= sl.y - 700 && hit.y <= sl.y + sl.d + 700;
    if (inside || nearBox) {
      if (hit.rayDistM < bestDist) {
        bestDist = hit.rayDistM;
        bestZ = szMm;
      }
    }
  }

  // 2. Bắt dính vào chiếu nghỉ đỉnh của vế cầu thang trung gian (0 < z + h < lvH - 350)
  for (const p of store.factory?.parts || []) {
    if (!isStairPart(p) || (p.levelId || 'lv-1') !== levelId) continue;
    const topZ = Math.round((Number(p.z) || 0) + (Number(p.h) || 0));
    if (topZ <= 350 || topZ >= lvH - 350) continue;
    const hit = intersectRayAtElevMm(liveRay, lvElev + topZ);
    if (!hit) continue;
    const sm = getStairGeometryMetrics(p);
    const landW = partLocalToWorld2D(p, sm.landingCenterLocal.lx, sm.landingCenterLocal.lz);
    const dLand = Math.hypot(hit.x - landW.x, hit.y - landW.y);
    const reach = Math.max(1000, Math.max(sm.landingRect.lxMax - sm.landingRect.lxMin, sm.landingRect.lzMax - sm.landingRect.lzMin) * 1.15);
    if (dLand <= reach && hit.rayDistM < bestDist) {
      bestDist = hit.rayDistM;
      bestZ = topZ;
    }
  }
  return bestZ;
}

function rectPointAtElev(clientX, clientY, elevOffsetMm = 0) {
  const lvElev = store.getLevelElevationMm(store.activeLevelId);
  if (elevOffsetMm > 0) {
    const liveRay = _updateRaycasterFromClient(clientX, clientY);
    if (liveRay) {
      const hit = intersectRayAtElevMm(liveRay, lvElev + elevOffsetMm);
      if (hit) return { x: hit.x, y: hit.y };
    }
  }
  return groundPointAt(clientX, clientY);
}

function currentFloorSpecFromUI(forEdit = false) {
  const surfEl = document.getElementById(forEdit ? 'selEditFloorSurface' : 'selFloorSurface');
  const twEl = document.getElementById(forEdit ? 'inpEditTileW' : 'inpTileW');
  const tlEl = document.getElementById(forEdit ? 'inpEditTileL' : 'inpTileL');
  const colEl = document.getElementById(forEdit ? 'inpEditFloorColor' : 'inpFloorColor');
  const txtEl = document.getElementById(forEdit ? 'inpEditSlabText' : 'inpSlabFloorLabel');
  const surface = surfEl?.value || 'tile';
  const tileW = parseTileInputToMm(twEl?.value || 60);
  const tileL = parseTileInputToMm(tlEl?.value || 60);
  const color = colEl?.value || '#cbd5e1';
  const floorLabel = String(txtEl?.value || '').trim();
  return { surface, tileW, tileL, color, ...(floorLabel ? { floorLabel } : {}) };
}

function updateRectPreview3D(p1, p2, altBypass = false) {
  if (!THREE) return;
  let minX = Math.min(p1.x, p2.x), maxX = Math.max(p1.x, p2.x);
  let minY = Math.min(p1.y, p2.y), maxY = Math.max(p1.y, p2.y);
  let w = Math.max(250, maxX - minX);
  let d = Math.max(250, maxY - minY);
  let willMerge = false;

  if (!altBypass && (buildTool === 'zone_5s' || buildTool === 'slab' || buildTool === 'room')) {
    const mType = document.getElementById('sel5sType')?.value || 'yellow_zone';
    const surf = document.getElementById('selFloorSurface')?.value || 'tile';
    const snapped = store.snapRectToNeighbors(
      { levelId: store.activeLevelId, x: minX, y: minY, w, d, markingType: mType, surface: surf },
      buildTool === 'zone_5s' ? 'marking' : 'slab',
      null,
      240
    );
    minX = snapped.x;
    minY = snapped.y;
    willMerge = buildTool === 'zone_5s' ? snapped.willMerge : false;
    scene3d.setAlignmentGuides(snapped.guides, store.getLevelElevationMm(store.activeLevelId));
  } else {
    scene3d.setAlignmentGuides([]);
  }

  const elevOffMm = (buildTool === 'slab' ? (Number(st.rectElevZ) || 0) : 0);
  const visY = (store.getLevelElevationMm(store.activeLevelId) + elevOffMm) * MM;
  const selSpec = FLOOR_MARKING_BY_ID[document.getElementById('sel5sType')?.value] || FLOOR_MARKING_TYPES[0];
  const previewColor = buildTool === 'zone_5s' ? selSpec.borderColor : (elevOffMm > 0 ? '#38bdf8' : '#fbbf24');
  if (!st.rectPreviewMesh) {
    const mat = new THREE.MeshBasicMaterial({ color: previewColor, transparent: true, opacity: 0.38, depthWrite: false });
    st.rectPreviewMesh = new THREE.Mesh(scene3d.unitBox, mat);
    scene3d.scene.add(st.rectPreviewMesh);
  } else {
    st.rectPreviewMesh.material.color.set(previewColor);
  }
  const previewH = buildTool === 'room' ? 0.45 : (buildTool === 'zone_5s' ? 0.04 : 0.08);
  st.rectPreviewMesh.scale.set(w * MM, previewH, d * MM);
  st.rectPreviewMesh.position.set((minX + w * 0.5) * MM, visY + previewH * 0.5, (minY + d * 0.5) * MM);

  const label = buildTool === 'room' ? 'Phòng' : buildTool === 'zone_5s' ? `Vạch ${selSpec.short}` : (elevOffMm > 0 ? `Hành lang +${fmtM(elevOffMm)}m` : 'Sàn');
  const mergeTip = willMerge ? ' • 🧲 Sát mép: Thả chuột để tự GỘP chung!' : (elevOffMm > 0 ? ' • 🪜 Nối chiếu nghỉ' : '');
  hint(`${label}: ${fmtM(w)} m × ${fmtM(d)} m (${(w * d / 1e6).toFixed(1)} m²) — Thả chuột để tạo${mergeTip}`);
  showRectCadDimensions(
    minX, minY, w, d,
    store.getLevelElevationMm(store.activeLevelId) + elevOffMm,
    buildTool === 'zone_5s' ? 0xf59e0b : 0x0ea5e9,
    buildTool === 'zone_5s' ? 'accent' : ''
  );
  scene3d.requestRender();
}

function commitSlabOrRoom(p1, p2, altBypass = false, elevZMm = 0) {
  let x = Math.min(p1.x, p2.x);
  let y = Math.min(p1.y, p2.y);
  const w = Math.abs(p2.x - p1.x);
  const d = Math.abs(p2.y - p1.y);

  if (buildTool === 'zone_5s') {
    if (w < 250 || d < 250) {
      toast('Kéo chuột rộng tối thiểu 0.25m × 0.25m để tạo ô vạch 5S', true);
      return;
    }
    const mType = document.getElementById('sel5sType')?.value || 'yellow_zone';
    const rawLbl = String(document.getElementById('inp5sLabel')?.value || '').trim();
    const rawFloorTxt = String(document.getElementById('inp5sFloorLabel')?.value || '').trim();
    const rawUph = Math.max(0, Math.round(Number(document.getElementById('inp5sTargetUph')?.value) || 0));
    const spec = FLOOR_MARKING_BY_ID[mType] || FLOOR_MARKING_TYPES[0];
    if (!altBypass) {
      const snapped = store.snapRectToNeighbors(
        { levelId: store.activeLevelId, x, y, w, d, markingType: mType },
        'marking',
        null,
        240
      );
      x = snapped.x;
      y = snapped.y;
    }
    const fm = store.addFloorMarking({
      levelId: store.activeLevelId,
      markingType: mType,
      label: rawLbl,
      ...(rawFloorTxt ? { floorLabel: rawFloorTxt } : {}),
      ...(rawUph > 0 ? { targetUph: rawUph } : {}),
      name: `${spec.short}${rawLbl ? ` [${rawLbl}]` : ''}`,
      x, y, w, d
    });
    const mergedN = !altBypass ? store.mergeFloorMarkingWithNeighbors(fm.id, false, false) : 0;
    if (rawUph > 0) {
      const lIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
      const hit = lIdx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId || 'lv-1', 100);
      if (hit?.lineKey) store.setLineTargetUph(hit.lineKey, rawUph, false, false);
    }
    syncBuildBarTo5s(fm, null);
    const uphHint = rawUph > 0 ? ` · ${rawUph} UPH (Takt ${computeTaktSecFromUph(rawUph)}s)` : '';
    toast(mergedN > 0
      ? `🧲 ${fm.name} (${fmtM(fm.w)}×${fmtM(fm.d)}m)${uphHint}`
      : `${fm.name} (${fmtM(fm.w)}×${fmtM(fm.d)}m)${uphHint}`);
    return;
  }

  if (w < 500 || d < 500) {
    toast('Vùng sàn quá nhỏ (kéo tối thiểu 0.5m × 0.5m)', true);
    return;
  }

  const cfg = currentFloorSpecFromUI(false);
  if (!altBypass && (buildTool === 'slab' || buildTool === 'room')) {
    const snapped = store.snapRectToNeighbors(
      { levelId: store.activeLevelId, x, y, w, d, surface: cfg.surface },
      'slab',
      null,
      240
    );
    x = snapped.x;
    y = snapped.y;
  }
  const zElevMm = buildTool === 'slab' ? Math.max(0, Math.round(Number(elevZMm) || 0)) : 0;
  const lv = store.getActiveLevel();
  const slab = store.addSlab({
    levelId: store.activeLevelId,
    name: `${buildTool === 'room' ? 'Phòng' : (zElevMm > 0 ? `Hành lang +${fmtM(zElevMm)}m` : 'Sàn')} ${fmtM(w)}×${fmtM(d)}m`,
    x, y, w, d,
    ...(zElevMm > 0 ? { z: zElevMm } : {}),
    ...cfg
  });
  const mergedSlabN = 0;

  if (buildTool === 'room') {
    const wallHM = Math.max(0.5, Math.min(15, parseFloat(document.getElementById('inpWallHeightM')?.value) || ((lv?.height || 3600) / 1000)));
    const wallH = Math.round(wallHM * 1000);
    const roomWall = {
      id: uid('wall'),
      kind: 'wall',
      levelId: store.activeLevelId,
      layer: '1_COLUMN_WALL',
      zoneId: store.activeZoneId,
      width: 200,
      height: wallH,
      points: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + d },
        { x, y: y + d },
        { x, y }
      ]
    };
    store.factory.paths.push(roomWall);
    store.emit('geometry');
  }
  syncBuildBarToSlab(slab);
  toast(mergedSlabN > 0 ? `🧲 ${slab.name}` : `${slab.name}`);
}

function finishWallDraft() {
  if (st.wallPts.length >= 2) {
    store.snapshot();
    if (buildTool === 'aisle_5s') {
      const dir = document.getElementById('selAisleDir')?.value || 'bi';
      const wM = Math.max(0.6, Math.min(8, parseFloat(document.getElementById('inpAisleWidthM')?.value) || 1.5));
      const aisleTxt = String(document.getElementById('inpAisleFloorLabel')?.value || '').trim();
      const pts = [...st.wallPts];
      pts[0] = snapPathEndpointToExisting(pts[0], 'aisle_5s', null, 260);
      pts[pts.length - 1] = snapPathEndpointToExisting(pts[pts.length - 1], 'aisle_5s', null, 260);
      const newPath = {
        id: uid('aisle'),
        kind: 'aisle_5s',
        flowDir: dir,
        ...(aisleTxt ? { floorLabel: aisleTxt } : {}),
        levelId: store.activeLevelId,
        layer: '2_WALKWAY',
        zoneId: store.activeZoneId,
        width: Math.round(wM * 1000),
        points: pts
      };
      store.factory.paths.push(newPath);
      store.selectedPathId = newPath.id;
      store.selectedMarkingId = null;
      store.selectedSlabId = null;
      const mergedN = store.mergePathWithNeighbors(newPath.id, 260, false);
      store.emit('geometry');
      syncBuildBarTo5s(null, newPath);
      toast(mergedN > 0
        ? `🧲 ${t('opt_mark_aisle')}`
        : `${t('opt_mark_aisle')} (${wM}m)`);
    } else {
      const lv = store.getActiveLevel();
      const lvId = store.activeLevelId || 'lv-1';
      const wallHM = Math.max(0.5, Math.min(15, parseFloat(document.getElementById('inpWallHeightM')?.value) || ((lv?.height || 3600) / 1000)));
      const existingWalls = (store.factory.paths || []).filter(p => p && p.kind === 'wall' && (p.levelId || 'lv-1') === lvId);
      const cleaned = cleanAndMergeWallPathMm(st.wallPts, existingWalls, { tolMm: 60, minSegMm: 80 });
      const createdWalls = [];
      for (const poly of cleaned.polylines) {
        if (!poly || poly.length < 2) continue;
        const newWall = {
          id: uid('wall'),
          kind: 'wall',
          levelId: lvId,
          layer: '1_COLUMN_WALL',
          zoneId: store.activeZoneId,
          width: 200,
          height: Math.round(wallHM * 1000),
          points: poly
        };
        store.factory.paths.push(newWall);
        createdWalls.push(newWall);
      }
      if (createdWalls.length) {
        const lastW = createdWalls[createdWalls.length - 1];
        store.selectedPathId = lastW.id;
        store.selectedMarkingId = null;
        store.selectedSlabId = null;
        let mergedWallN = 0;
        for (const cw of createdWalls) {
          if (store.factory.paths.some(p => p.id === cw.id)) {
            mergedWallN += store.mergePathWithNeighbors(cw.id, 120, false);
          }
        }
        store.emit('geometry');
        syncBuildBarTo5s(null, store.factory.paths.find(p => p.id === store.selectedPathId) || lastW);
        if (cleaned.trimmedOverlapCount > 0) {
          toast(`${t('opt_draw_wall')} · ${t('wall_overlap_trimmed', { n: cleaned.trimmedOverlapCount })}`);
        } else {
          toast(mergedWallN > 0
            ? `🧲 ${t('opt_draw_wall')}`
            : `${t('opt_draw_wall')} (${cleaned.keptSegCount})`);
        }
      } else if (cleaned.trimmedOverlapCount > 0) {
        toast(t('wall_overlap_trimmed', { n: cleaned.trimmedOverlapCount }));
      }
    }
  }
  st.wallPts = [];
  st.wallLengthTyped = '';
  scene3d.setAlignmentGuides([]);
  scene3d.setActiveSnapAnchorHighlight?.(null);
}

function syncBuildBarTo5s(fm = null, pathObj = null) {
  if (fm) {
    const selT = document.getElementById('selEdit5sType');
    const inpL = document.getElementById('inpEdit5sLabel');
    const inpFL = document.getElementById('inpEdit5sText');
    const inpUph = document.getElementById('inpEdit5sTargetUph');
    const lblTakt = document.getElementById('lblEdit5sTakt');
    const inpWM = document.getElementById('inpEdit5sWM');
    const inpDM = document.getElementById('inpEdit5sDM');
    if (selT) selT.value = fm.markingType || 'yellow_zone';
    if (inpL && document.activeElement !== inpL) inpL.value = fm.label || '';
    if (inpFL && document.activeElement !== inpFL) inpFL.value = fm.floorLabel || '';
    const fmUph = Math.max(0, Math.round(Number(fm.targetUph) || 0));
    if (inpUph && document.activeElement !== inpUph) inpUph.value = fmUph > 0 ? String(fmUph) : '';
    if (lblTakt) {
      const tk = computeTaktSecFromUph(fmUph);
      lblTakt.textContent = tk ? `Takt: ${tk}s` : 'Takt: —';
    }
    if (inpWM && document.activeElement !== inpWM) inpWM.value = (fm.w / 1000).toFixed(2).replace(/\.?0+$/, '');
    if (inpDM && document.activeElement !== inpDM) inpDM.value = (fm.d / 1000).toFixed(2).replace(/\.?0+$/, '');
    sync5sSwatchesActive(fm.markingType || 'yellow_zone', 'editFiveSSwatches');
  } else if (pathObj && pathObj.kind === 'wall') {
    const inpWH = document.getElementById('inpEditWallHeightM');
    if (inpWH && document.activeElement !== inpWH) {
      inpWH.value = ((pathObj.height || 3600) / 1000).toFixed(1).replace(/\.0$/, '');
    }
  } else if (pathObj) {
    const selD = document.getElementById('selEditAisleDir');
    const inpW = document.getElementById('inpEditAisleWidthM');
    const inpFL = document.getElementById('inpEditAisleText');
    if (selD) selD.value = pathObj.flowDir || 'bi';
    if (inpW && document.activeElement !== inpW) inpW.value = ((pathObj.width || 1500) / 1000).toFixed(1).replace(/\.0$/, '');
    if (inpFL && document.activeElement !== inpFL) inpFL.value = pathObj.floorLabel || '';
  }
  syncBuildBarVisibility();
}

function syncBuildBarToSlab(slab) {
  const tileWrap = document.getElementById('editTileSizeWrap');
  const surfSel = document.getElementById('selEditFloorSurface');
  const inpSW = document.getElementById('inpEditSlabWM');
  const inpSD = document.getElementById('inpEditSlabDM');
  const inpSZ = document.getElementById('inpEditSlabZM');
  const inpSFL = document.getElementById('inpEditSlabText');
  const inpTW = document.getElementById('inpEditTileW');
  const inpTL = document.getElementById('inpEditTileL');
  const inpCol = document.getElementById('inpEditFloorColor');

  if (!slab) {
    if (inpSFL && document.activeElement !== inpSFL) inpSFL.value = '';
    if (inpSZ && document.activeElement !== inpSZ) inpSZ.value = '0';
    if (tileWrap && surfSel) tileWrap.classList.toggle('hidden', surfSel.value !== 'tile');
    syncBuildBarVisibility();
    return;
  }

  if (surfSel) surfSel.value = slab.surface || 'tile';
  if (inpTW) inpTW.value = Math.round((slab.tileW || 600) / 10);
  if (inpTL) inpTL.value = Math.round((slab.tileL || 600) / 10);
  if (inpCol) inpCol.value = slab.color || '#cbd5e1';
  if (inpSW && document.activeElement !== inpSW) inpSW.value = (slab.w / 1000).toFixed(2).replace(/\.?0+$/, '');
  if (inpSD && document.activeElement !== inpSD) inpSD.value = (slab.d / 1000).toFixed(2).replace(/\.?0+$/, '');
  if (inpSZ && document.activeElement !== inpSZ) inpSZ.value = ((Number(slab.z) || 0) / 1000).toFixed(2).replace(/\.?0+$/, '');
  if (inpSFL && document.activeElement !== inpSFL) inpSFL.value = slab.floorLabel || '';
  const btnUnmerge = document.getElementById('btnUnmergeEditSlab');
  if (btnUnmerge) {
    const hasSharedWs = Boolean(
      slab.workshopId &&
      (store.factory.slabs || []).some(other => other && other.id !== slab.id && other.workshopId === slab.workshopId)
    );
    btnUnmerge.classList.toggle('hidden', !hasSharedWs);
  }
  const btnRoof = document.getElementById('btnToggleEditSlabRoof');
  const lblRoof = document.getElementById('lblEditSlabRoofState');
  const selRoofStyle = document.getElementById('selEditSlabRoofStyle');
  if (btnRoof || selRoofStyle) {
    const wsId = store.resolveWorkshopIdForSlab?.(slab);
    const ws = wsId ? store.getWorkshopById?.(wsId) : null;
    const isRoofOn = Boolean(ws ? ws.roofEnabled : slab.roofEnabled);
    const rStyle = (ws ? ws.roofStyle : slab.roofStyle) === 'metal' ? 'metal' : 'flat';
    const isRaisedLanding = (Number(slab.z) || 0) > 350;
    btnRoof?.classList.toggle('on', isRoofOn);
    btnRoof?.closest('.ae-row')?.classList.toggle('hidden', isRaisedLanding);
    if (lblRoof) lblRoof.textContent = t(isRoofOn ? 'ws_roof_on' : 'ws_roof_off');
    if (selRoofStyle) {
      selRoofStyle.value = rStyle;
      selRoofStyle.classList.toggle('hidden', !isRoofOn);
    }
  }
  if (tileWrap && surfSel) tileWrap.classList.toggle('hidden', surfSel.value !== 'tile');
  syncBuildBarVisibility();
}

// ==================== LỆNH ZOOM KIỂU AUTOCAD (PHÍM Z) ====================
const zoomMarquee = document.getElementById('zoomMarquee');

function enterCadZoomMode() {
  stopPlacing();
  st.mode = 'zoomWin';
  st.zoomStart = null;
  hint('ZOOM (CAD): Kéo chuột quét vùng cần phóng to • Phím E: Toàn cảnh • Phím S: Vật đang chọn • Esc: Hủy');
}

function applyZoomWindow(sx1, sy1, sx2, sy2) {
  const p1 = groundPointAt(sx1, sy1);
  const p2 = groundPointAt(sx2, sy2);
  if (!p1 || !p2) {
    scene3d.frameVisibleOrSelected(false, false);
    return;
  }
  const cx = (p1.x + p2.x) * 0.5;
  const cy = (p1.y + p2.y) * 0.5;
  const span = Math.max(2500, Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
  const visZ = store.getLevelElevationMm(store.activeLevelId);
  const dist = span * 0.95;
  scene3d.flyToPoseMm(
    { x: cx - dist * 0.16, y: cy + dist * 0.86, z: visZ + dist * 0.72 },
    { x: cx, y: cy, z: visZ + 400 },
    380
  );
}

// ==================== NÚT NỔI KHI CHỌN ĐỒ VẬT ====================
const selToolbar = document.getElementById('selToolbar');
const accPanel = document.getElementById('accPanel');

function isConfigurableConveyor(part) {
  if (!part) return false;
  const aid = String(part.assetId || '');
  return Boolean(
    part.moduleId === 'belt_conveyor_1m' ||
    part.moduleId === 'pth_chain_conveyor' ||
    part.moduleId === 'wheel_manual_conveyor' ||
    part.moduleId === 'jig_return_horiz_conveyor' ||
    part.moduleId === 'jig_xfer_cross_conveyor' ||
    part.moduleId === 'ball_transfer_table' ||
    part.moduleId === 'curved_conveyor' ||
    part.shape === 'conveyor' ||
    aid.startsWith('CNV_')
  );
}

function supportsFullBeltAccessories(part) {
  return supportsFullStraightAccessories(part);
}

function isStretchableConveyor(part) {
  if (!part) return false;
  if (isFixedNonStretchConveyor(part) || isCurvedConveyorPart(part)) return false;
  const aid = String(part.assetId || '');
  if (aid === 'CNV_BALL_TRANSFER_01' || aid === 'CNV_CHAIN_TRACK_01') return false; // Chỉnh bằng hàng Dài × Rộng chuẩn
  if (
    aid === 'CNV_PTH_CHAIN_01' ||
    aid === 'CNV_WHEEL_MANUAL_01' ||
    aid === 'CNV_JIG_RETURN_HORIZ_01' ||
    aid === 'CNV_JIG_XFER_CROSS_01' ||
    aid === 'CNV_ROLLER_2M_01'
  ) {
    return true;
  }
  return Boolean(isConfigurableConveyor(part) || part.traits?.is_return_conveyor || part.traits?.stretchable === true);
}

function isVehiclePart(part) {
  return isVehicleCapablePart(part);
}

function isLifterPart(part) {
  if (!part) return false;
  return Boolean(String(part.assetId || '').startsWith('JIG_LIFTER') || part.traits?.lifter);
}

function isOperatorPart(part) {
  if (!part || isCrowdGroupPart(part) || isMultiPurposeOpPart(part) || part.isBatchOp) return false;
  return Boolean(part.groupId === 7 || part.shape === 'operator' || String(part.assetId || '').startsWith('OPR_') || part.traits?.operator);
}

function isAnyConveyorPart(part) {
  if (!part) return false;
  return Boolean(
    isStretchableConveyor(part) ||
    String(part.assetId || '').startsWith('CNV_') ||
    part.traits?.conveyor_path
  );
}

function isCapacityFeederPart(part) {
  if (!part) return false;
  if (isLifterPart(part) || String(part.assetId || '').startsWith('LGC_')) return false;
  if (part.assetId === 'CNV_JIG_RETURN_01' || part.traits?.is_return_conveyor) return false;
  const aid = String(part.assetId || '');
  const eff = getEffectiveContract(part);
  return Boolean(
    eff.traits?.auto_input ||
    aid === 'MCH_LOADER_IN_01' ||
    (aid.startsWith('STR_') && part.containerKind === 'input')
  );
}

function isTestEquipmentPart(part) {
  if (!part) return false;
  if (isFlexibleMachinePart(part)) return true;
  const aid = String(part.assetId || '');
  return Boolean(
    aid.startsWith('STN_') ||
    part.shape === 'workstation'
  );
}

function isRoofNameEligiblePart(part) {
  if (!part || isOperatorPart(part) || isMultiPurposeOpPart(part) || isElevatorPart(part) || isCrowdGroupPart(part) || isWaypointPinPart(part)) return false;
  const aid = String(part.assetId || '');
  if (aid.startsWith('CNT_') || aid.startsWith('FAC_') || ['column', 'door', 'roller_door', 'window', 'stairs', 'stairs_l', 'stairs_u', 'tote', 'box', 'carton', 'pallet', 'pallet_empty'].includes(part.shape)) {
    return false;
  }
  if (aid.includes('STOOL') || aid.includes('CHAIR') || part.shape === 'chair') return false;
  return Boolean(
    aid.startsWith('MCH_') ||
    aid.startsWith('STN_') ||
    aid.startsWith('JIG_LIFTER') ||
    aid.startsWith('STR_RACK') ||
    aid.startsWith('STR_FLOW') ||
    ['machine', 'oven', 'robot', 'workstation'].includes(part.shape) ||
    part.traits?.processor ||
    part.traits?.auto_input
  );
}

function nextAutoStationCode(prefix = 'A', x = null, y = null, levelId = null) {
  const effLv = levelId || store.activeLevelId || 'lv-1';
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const targetLineKey = (x !== null && y !== null)
    ? (lineIdx.resolvePartLine({ x, y, levelId: effLv })?.lineKey || '')
    : '';
  const used = new Set(
    (store.factory.parts || [])
      .filter(p => {
        if (!isOperatorPart(p) || !p.stationCode) return false;
        const pLineKey = lineIdx.resolvePartLine(p)?.lineKey || '';
        if (!targetLineKey && (p.levelId || 'lv-1') !== effLv) return false;
        return pLineKey === targetLineKey;
      })
      .map(p => normalizeLabelKey(p.stationCode))
  );
  let i = 1;
  while (used.has(normalizeLabelKey(`${prefix}${i}`))) i += 1;
  return `${prefix}${i}`;
}

function startVehRouteDraft(part) {
  stopPlacing();
  st.mode = 'drawVehPath';
  st.vehRouteId = part.id;
  st.vehRoutePts = [{ x: part.x, y: part.y }];
  hideSelToolbar();
  const lvElev = store.getLevelElevationMm(part.levelId || 'lv-1');
  scene3d.setRouteDraftOverlay(st.vehRoutePts, lvElev);
  hint('Click từng điểm trên sàn để vẽ đường dẫn cho Xe nâng • Chuột phải hoặc Enter để lưu • Esc hủy');
}

function finishVehRouteDraft(commit = true) {
  const vid = st.vehRouteId;
  const pts = [...st.vehRoutePts];
  st.mode = 'idle';
  st.vehRouteId = null;
  st.vehRoutePts = [];
  scene3d.setRouteDraftOverlay([]);
  hint(null);

  if (commit && vid && pts.length >= 2) {
    store.updatePart(vid, { waypoints: pts, routeLoop: false, vehMode: 'manual' }, true);
    if (workspaceMode === 'sim') {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics());
    }
    toast(`🛣️ Đã lưu đường dẫn hướng ${pts.length} điểm cho xe nâng`);
  }
}

function resolveChuteDrawSpanConfig(existingPart = null) {
  const sortedLvs = [...(store.factory.levels || [])].sort((a, b) => (Number(a.elevation) || 0) - (Number(b.elevation) || 0));
  let baseLv = sortedLvs[0] || { id: 'lv-1', elevation: 0 };
  let topLv = null;
  if (existingPart) {
    baseLv = sortedLvs.find(l => l.id === (existingPart.levelId || baseLv.id)) || baseLv;
    if (existingPart.targetLevelId) {
      const cand = sortedLvs.find(l => l.id === existingPart.targetLevelId && (Number(l.elevation) || 0) > (Number(baseLv.elevation) || 0) + 400);
      if (cand) topLv = cand;
    }
    if (!topLv && sortedLvs.length > 1) {
      topLv = sortedLvs.find(l => (Number(l.elevation) || 0) > (Number(baseLv.elevation) || 0) + 400) || null;
    }
  } else if (sortedLvs.length > 1) {
    const actLv = sortedLvs.find(l => l.id === store.activeLevelId) || sortedLvs[0];
    if ((Number(actLv.elevation) || 0) > (Number(sortedLvs[0].elevation) || 0) + 400) {
      baseLv = sortedLvs[0];
      topLv = actLv;
    } else {
      baseLv = actLv;
      topLv = sortedLvs.find(l => (Number(l.elevation) || 0) > (Number(baseLv.elevation) || 0) + 400) || null;
    }
  }
  const baseElevMm = Number(baseLv?.elevation) || 0;
  const spanMm = topLv ? Math.max(1800, (Number(topLv.elevation) || 0) - baseElevMm) : Math.max(1800, Number(existingPart?.h) || 3600);
  const botDzMm = existingPart?.hasCatchBin === false ? 480 : 1020;
  const topDzMm = Math.round(spanMm + 750);
  return {
    baseLvId: baseLv?.id || 'lv-1',
    topLvId: topLv?.id || null,
    baseElevMm,
    topDzMm,
    botDzMm
  };
}

function updateChutePathPreview(hoverPtMm = null) {
  const xyPts = hoverPtMm ? [...st.chuteDrawPts, hoverPtMm] : [...st.chuteDrawPts];
  if (!xyPts.length) {
    scene3d.setChuteDraftOverlay?.([]);
    hint(t('chute_draw_start_hint'));
    return;
  }
  const pts3d = xyPts.length >= 2
    ? interpolateChutePathZ(xyPts, st.chuteDrawTopDzMm, st.chuteDrawBotDzMm)
    : [{ x: xyPts[0].x, y: xyPts[0].y, z: st.chuteDrawTopDzMm }];
  scene3d.setChuteDraftOverlay?.(pts3d, {
    baseElevMm: st.chuteDrawBaseElevMm,
    style: st.chuteDrawStyle,
    diameterMm: st.chuteDrawDiameterMm,
    autoSupports: true
  });
  if (pts3d.length >= 2) {
    const info = analyzeChutePath(pts3d, {
      style: st.chuteDrawStyle,
      diameterMm: st.chuteDrawDiameterMm,
      autoSupports: true
    });
    const lastSeg = info.segments[info.segments.length - 1];
    const slopeTxt = lastSeg ? Math.round(lastSeg.slopeDeg) : Math.round(info.minSlopeDeg);
    const statusTxt = info.overallStatus === 'bad'
      ? t('chute_slope_bad')
      : (info.overallStatus === 'warn' ? t('chute_slope_warn') : t('chute_slope_ok'));
    hint(t('chute_draw_hint', {
      n: st.chuteDrawPts.length,
      len: info.totalLengthM.toFixed(1),
      slope: slopeTxt,
      status: statusTxt
    }));
  } else {
    hint(t('chute_draw_start_hint'));
  }
}

function startChutePathDraft(existingPart = null, styleOverride = null) {
  if (!guardNotViewOnlyShare()) return;
  stopPlacing();
  closeTrayContext();
  hideSelToolbar();
  hideAccPanel();
  const cfg = resolveChuteDrawSpanConfig(existingPart);
  st.mode = 'drawChutePath';
  st.chuteDrawPartId = existingPart?.id || null;
  st.chuteDrawStyle = styleOverride || existingPart?.chuteStyle || 'outdoor_round';
  st.chuteDrawDiameterMm = Number(existingPart?.chuteDiameterMm) || (st.chuteDrawStyle === 'outdoor_canopy' ? 700 : st.chuteDrawStyle === 'outdoor_box' ? 650 : 600);
  st.chuteDrawBaseLvId = cfg.baseLvId;
  st.chuteDrawTopLvId = cfg.topLvId;
  st.chuteDrawBaseElevMm = cfg.baseElevMm;
  st.chuteDrawTopDzMm = cfg.topDzMm;
  st.chuteDrawBotDzMm = cfg.botDzMm;
  st.chuteDrawPts = [];
  scene3d.setChuteDraftOverlay?.([]);
  hint(t('chute_draw_start_hint'));
}

function finishChutePathDraft(commit = true) {
  const editId = st.chuteDrawPartId;
  const pts = [...st.chuteDrawPts];
  const style = st.chuteDrawStyle || 'outdoor_round';
  const diamMm = st.chuteDrawDiameterMm || 600;
  const baseLvId = st.chuteDrawBaseLvId || 'lv-1';
  const topLvId = st.chuteDrawTopLvId || null;
  const topDzMm = st.chuteDrawTopDzMm || 4350;
  const botDzMm = st.chuteDrawBotDzMm || 1020;

  st.mode = 'idle';
  st.chuteDrawPartId = null;
  st.chuteDrawPts = [];
  scene3d.setChuteDraftOverlay?.([]);
  scene3d.controls.enabled = true;
  hint(null);

  if (!commit || pts.length < 2) return;

  const pts3d = interpolateChutePathZ(pts, topDzMm, botDzMm);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of pts3d) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const cx = Math.round((minX + maxX) * 0.5);
  const cy = Math.round((minY + maxY) * 0.5);
  const spanL = Math.max(1400, Math.round((maxX - minX) + 1200));
  const spanW = Math.max(1200, Math.round((maxY - minY) + 1200));
  const chutePath = pts3d.map(pt => ({
    dx: Math.round(pt.x - cx),
    dy: Math.round(pt.y - cy),
    dz: Math.max(250, Math.round(pt.z))
  }));

  let finalPart = null;
  if (editId) {
    store.updatePart(editId, {
      x: cx,
      y: cy,
      rotDeg: 0,
      l: spanL,
      w: spanW,
      levelId: baseLvId,
      targetLevelId: topLvId,
      chuteStyle: style,
      chuteDiameterMm: diamMm,
      chutePath
    }, true);
    finalPart = store.factory.parts.find(p => p.id === editId) || null;
  } else {
    const allCatalog = store.getAllCatalog();
    const baseTpl = allCatalog.find(x => x.tplId === 'st-chute-out-round')
      || allCatalog.find(x => x.shape === 'trash_chute');
    if (baseTpl) {
      finalPart = store.addPart(baseTpl, {
        x: cx,
        y: cy,
        z: 0,
        rotDeg: 0,
        l: spanL,
        w: spanW,
        levelId: baseLvId,
        targetLevelId: topLvId,
        chuteStyle: style,
        chuteDiameterMm: diamMm,
        cutsUpperSlab: false,
        hasCatchBin: true,
        autoSupports: true,
        chutePath
      });
    }
  }

  if (finalPart) {
    const info = analyzeChutePath(chutePath, { style, diameterMm: diamMm, autoSupports: finalPart.autoSupports !== false });
    store.selectedIds = new Set([finalPart.id]);
    store.emit('selection');
    updateSelToolbar();
    openAccPanelAt(finalPart);
    toast(t('chute_draw_saved_toast', { n: chutePath.length, len: info.totalLengthM.toFixed(1) }));
  }
}

function delete3DRouteHit(routeHit) {
  if (!routeHit) return false;
  if (routeHit.kind === 'veh_route' && routeHit.partId) {
    const veh = (store.factory.parts || []).find(p => p.id === routeHit.partId);
    if (!veh || !Array.isArray(veh.waypoints) || !veh.waypoints.length) return false;
    scene3d.setHoveredRoute?.(null);
    st.hoverRouteActive = false;
    store.updatePart(veh.id, { waypoints: [], routeLoop: false, vehMode: 'auto_flow' }, true);
    if (workspaceMode === 'sim' || simEngine.simTime > 0) {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics());
    }
    updateSelToolbar();
    hint(null);
    toast(t('route_deleted_toast'));
    return true;
  }
  if (routeHit.kind === 'op_link' && routeHit.partId) {
    const cnt = (store.factory.parts || []).find(p => p.id === routeHit.partId);
    if (!cnt || !cnt.linkedOpId) return false;
    scene3d.setHoveredRoute?.(null);
    st.hoverRouteActive = false;
    store.updatePart(cnt.id, { linkedOpId: null }, true);
    if (workspaceMode === 'sim' || simEngine.simTime > 0) {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics());
    }
    updateSelToolbar();
    hint(null);
    toast(t('op_link_deleted_toast'));
    return true;
  }
  if (routeHit.kind === 'crowd_edge' && routeHit.edgeId) {
    const cr = store.factory?.crowdRouting || store.factory?.routing?.crowdRouting;
    if (!cr || !Array.isArray(cr.edges)) return false;
    const beforeLen = cr.edges.length;
    if (!cr.edges.some(e => e.id === routeHit.edgeId)) return false;
    scene3d.setHoveredRoute?.(null);
    st.hoverRouteActive = false;
    store.snapshot();
    cr.edges = cr.edges.filter(e => e.id !== routeHit.edgeId);
    cr.autoSync = false;
    if (cr.edges.length === beforeLen) return false;
    store.emit('geometry');
    simEngine.rebuildNetwork();
    renderRoutingBoard();
    updateSelToolbar();
    updateSimBarUI(simEngine.getMetrics());
    hint(null);
    toast(t('route_deleted_toast'));
    return true;
  }
  return false;
}

function hideSelToolbar() {
  const wasOpen = !selToolbar.classList.contains('hidden');
  selToolbar.classList.add('hidden');
  lastSelToolbarKey = '';
  if (wasOpen && typeof scene3d !== 'undefined' && scene3d) {
    scene3d.requestRender?.();
  }
}

function positionSelToolbarNearAnchor(fallbackSx, fallbackSy) {
  const selEntry = popups.windows.get('sel');
  if (selEntry && selEntry.customMoved) {
    popups.clampAll();
    return;
  }
  const ax = lastPickAnchor ? lastPickAnchor.x : fallbackSx;
  const ay = lastPickAnchor ? lastPickAnchor.y : fallbackSy;
  popups.placeNearCursor(selToolbar, ax, ay, {
    excludeIds: ['sel'],
    fallbackW: 360,
    fallbackH: 205,
    gap: 18
  });
  popups.bringToFront('sel');
}

function formatLiveContainerFillText(part, liveCnt) {
  const cap = Math.max(1, Math.round(Number(part?.capacity) || getDefaultContainerCapacity(part)));
  if (!liveCnt) return `0 / ${cap}`;
  const effCnt = simEngine.getEffectiveContainerCount(part.id);
  const curTotal = effCnt ? effCnt.totalStored : liveCnt.storedCount;
  const childNote = effCnt && effCnt.childCount > 0 ? ` ${t('sel_cnt_boxes', { n: effCnt.childCount })}` : '';
  const isAggParent = Boolean(effCnt && effCnt.childCount > 0);
  const stopNote = liveCnt.carriedByAgvId
    ? t('sel_cnt_carried')
    : (liveCnt.role === 'input' || liveCnt.role === 'jig') && curTotal <= 0
      ? (liveCnt.role === 'jig' ? t('sel_cnt_no_jig') : t('sel_cnt_empty'))
      : (liveCnt.role === 'output' || isAggParent) && curTotal >= cap
        ? t('sel_cnt_full')
        : '';
  return `${curTotal} / ${cap}${childNote}${stopNote}`;
}

let _selProjVec = null;
let _cachedCanvasRect = null;
let _selReposRaf = 0;

function getCachedCanvasRect() {
  if (!_cachedCanvasRect && canvas) {
    _cachedCanvasRect = canvas.getBoundingClientRect();
  }
  return _cachedCanvasRect || { width: window.innerWidth || 1280, height: window.innerHeight || 720, left: 0, top: 0 };
}

function repositionSelToolbarOnly() {
  if (!ready || st.mode !== 'idle' || isBuildToolActive() || workspaceMode === 'present') return;
  if (!selToolbar || selToolbar.classList.contains('hidden')) return;
  const sel = store.getSelectedParts();
  if (!sel.length) return;
  if (!THREE || !scene3d.camera) return;
  if (!_selProjVec) _selProjVec = new THREE.Vector3();
  if (sel.length > 1) {
    const cx = sel.reduce((s, x) => s + x.x, 0) / sel.length;
    const cy = sel.reduce((s, x) => s + x.y, 0) / sel.length;
    let maxTop = 0;
    for (let i = 0; i < sel.length; i++) {
      const x = sel[i];
      const lv = store.getLevelElevationMm(x.levelId || 'lv-1');
      const top = (lv + (x.z || 0) + x.h) * MM;
      if (top > maxTop) maxTop = top;
    }
    _selProjVec.set(cx * MM, maxTop + 0.4, cy * MM);
  } else {
    const p = sel[0];
    const lvElev = store.getLevelElevationMm(p.levelId || 'lv-1');
    _selProjVec.set(p.x * MM, (lvElev + (p.z || 0) + p.h) * MM + 0.4, p.y * MM);
  }
  _selProjVec.project(scene3d.camera);
  if (_selProjVec.z > 1) return;
  const rect = getCachedCanvasRect();
  const sx = (_selProjVec.x * 0.5 + 0.5) * rect.width;
  const sy = (-_selProjVec.y * 0.5 + 0.5) * rect.height;
  positionSelToolbarNearAnchor(sx, sy);
}

function scheduleSelToolbarReposition() {
  if (_selReposRaf || !selToolbar || selToolbar.classList.contains('hidden')) return;
  _selReposRaf = requestAnimationFrame(() => {
    _selReposRaf = 0;
    repositionSelToolbarOnly();
  });
}

function updateSelToolbar() {
  if (suppressSelToolbarOnce) {
    suppressSelToolbarOnce = false;
    hideSelToolbar();
    return;
  }
  const rbEl = document.getElementById('routingBoard');
  const lrbEl = document.getElementById('lineResourceBoard');
  const modalOpen = Boolean(
    (rbEl && !rbEl.classList.contains('hidden')) ||
    (lrbEl && !lrbEl.classList.contains('hidden'))
  );
  if (!ready || st.mode !== 'idle' || isBuildToolActive() || workspaceMode === 'present' || modalOpen) {
    hideSelToolbar();
    accPanel.classList.add('hidden');
    return;
  }
  const sel = store.getSelectedParts();
  if (!sel.length) {
    hideSelToolbar();
    accPanel.classList.add('hidden');
    return;
  }
  const selKey = sel.map(x => x.id).sort().join(',');
  const selKeyChanged = selKey !== lastSelToolbarKey;
  if (selKeyChanged) {
    lastSelToolbarKey = selKey;
  }

  const multiBar = document.getElementById('selMultiBar');
  const singleBody = document.getElementById('selSingleBody');
  const expandBtn = document.getElementById('btnSelExpand');
  const cInfo = document.getElementById('selContractInfo');

  if (sel.length > 1) {
    accPanel.classList.add('hidden');
    singleBody.classList.add('hidden');
    cInfo.classList.add('hidden');
    expandBtn.classList.add('hidden');
    multiBar.classList.remove('hidden');

    const cx = sel.reduce((s, x) => s + x.x, 0) / sel.length;
    const cy = sel.reduce((s, x) => s + x.y, 0) / sel.length;
    const maxTop = sel.reduce((m, x) => {
      const lv = store.getLevelElevationMm(x.levelId || 'lv-1');
      return Math.max(m, (lv + (x.z || 0) + x.h) * MM);
    }, 0);
    if (!_selProjVec) _selProjVec = new THREE.Vector3();
    _selProjVec.set(cx * MM, maxTop + 0.4, cy * MM);
    _selProjVec.project(scene3d.camera);
    if (_selProjVec.z > 1) { hideSelToolbar(); return; }
    const rect = getCachedCanvasRect();
    const sx = (_selProjVec.x * 0.5 + 0.5) * rect.width;
    const sy = (-_selProjVec.y * 0.5 + 0.5) * rect.height;

    document.getElementById('selTitle').innerHTML = `<b>${_escRes(t('sel_group_title', { n: sel.length }))}</b>`;
    document.getElementById('lblMultiCount').textContent = t('selected_count', { n: sel.length });

    // Hiển thị tổng chiều dài nhịp (ΣL) khi chọn cụm băng tải / lò hàn / máy + nút sinh nhanh Băng hồi gầm & Băng tầng trên!
    const multiSpanRow = document.getElementById('multiSpanRow');
    const lblMultiSpan = document.getElementById('lblMultiSpan');
    const spanInfo = computeSelectionSpan(sel);
    if (multiSpanRow && lblMultiSpan) {
      const showSpan = Boolean(spanInfo && spanInfo.count >= 2);
      multiSpanRow.classList.toggle('hidden', !showSpan);
      if (showSpan) {
        lblMultiSpan.textContent = t('sel_multi_span', { m: fmtM(spanInfo.l), n: spanInfo.count });
      }
    }

    const batchRow = document.getElementById('multiBatchEdit');
    const lblBatch = document.getElementById('lblBatchField');
    const inpBatch = document.getElementById('inpBatchVal');
    const selBatchConv = document.getElementById('selBatchConvField');
    const allOps = sel.every(isOperatorPart);
    const allCnt = sel.every(isContainerCapablePart);
    const allConv = sel.every(isAnyConveyorPart);
    if (selBatchConv) selBatchConv.classList.toggle('hidden', !allConv);
    const convBatchMode = (allConv && selBatchConv?.value === 'conv_height') ? 'conv_height' : 'conv_pitch';
    batchRow.dataset.batchKind = allOps ? 'op_ct' : allCnt ? 'cnt_cap' : allConv ? convBatchMode : '';
    batchRow.classList.toggle('hidden', !(allOps || allCnt || allConv));
    if (allOps) {
      lblBatch.textContent = t('sel_batch_ct');
      inpBatch.step = '0.2';
      inpBatch.min = '0.1';
      if (document.activeElement !== inpBatch) inpBatch.value = String(Number(sel[0].cycleTimeSec || 1.5));
    } else if (allCnt) {
      lblBatch.textContent = t('sel_batch_cap');
      inpBatch.step = '1';
      inpBatch.min = '1';
      if (document.activeElement !== inpBatch) inpBatch.value = String(Number(sel[0].capacity || getDefaultContainerCapacity(sel[0])));
    } else if (allConv && convBatchMode === 'conv_height') {
      lblBatch.textContent = t('sel_batch_conv_h');
      inpBatch.step = '0.05';
      inpBatch.min = '0.22';
      if (document.activeElement !== inpBatch) inpBatch.value = ((Number(sel[0].h) || 800) / 1000).toFixed(2).replace(/\.?0+$/, '');
    } else if (allConv) {
      lblBatch.textContent = t('sel_batch_pitch');
      inpBatch.step = '0.2';
      inpBatch.min = '0.1';
      if (document.activeElement !== inpBatch) inpBatch.value = String(Number(sel[0].pitchSec || 1.5));
    }

    selToolbar.classList.remove('hidden');
    positionSelToolbarNearAnchor(sx, sy);
    return;
  }

  multiBar.classList.add('hidden');
  singleBody.classList.remove('hidden');
  expandBtn.classList.remove('hidden');

  const p = sel[0];
  const isConv = isConfigurableConveyor(p);

  if (!accPanel.classList.contains('hidden') && (selKeyChanged || !accPanel.contains(document.activeElement))) {
    renderAccPanel(p);
  }

  const lvElev = store.getLevelElevationMm(p.levelId || 'lv-1');
  const chuteSpan = isTrashChutePart(p) ? resolveTrashChuteSpan(p, store.factory.levels || []) : null;
  let anchorTopMm = lvElev + (p.z || 0) + (chuteSpan ? chuteSpan.totalSpanMm : p.h);
  if (chuteSpan && chuteSpan.intakeLevels?.length) {
    const actIntake = chuteSpan.intakeLevels.find(il => il.id === store.activeLevelId);
    if (actIntake) {
      anchorTopMm = store.getLevelElevationMm(actIntake.id) + 1150;
    }
  }
  if (!_selProjVec) _selProjVec = new THREE.Vector3();
  _selProjVec.set(p.x * MM, anchorTopMm * MM + 0.4, p.y * MM);
  _selProjVec.project(scene3d.camera);
  if (_selProjVec.z > 1) { hideSelToolbar(); return; }

  const rect = getCachedCanvasRect();
  const sx = (_selProjVec.x * 0.5 + 0.5) * rect.width;
  const sy = (-_selProjVec.y * 0.5 + 0.5) * rect.height;

  const isOp = isOperatorPart(p);
  document.getElementById('btnStackUp').classList.toggle('hidden', !(p.stackable || p.canSupportTop || isStairPart(p) || isTrashChutePart(p)));
  const tierInfo = getMultiTierHostInfo(p);
  const cycleTierBtn = document.getElementById('btnCycleTier');
  if (cycleTierBtn) {
    cycleTierBtn.classList.toggle('hidden', !tierInfo);
    if (tierInfo) {
      const sp = cycleTierBtn.querySelector('span');
      const curTier = tierInfo.tiers[tierInfo.currentTierIndex];
      if (sp) sp.textContent = `${curTier?.tierLabel?.split(' ')[0] || 'Tầng'} ${(tierInfo.currentTierIndex + 1)}/${tierInfo.tiers.length} ⇅`;
      cycleTierBtn.title = `Đang ở ${curTier?.tierLabel || ''} trên "${tierInfo.host.name}" • Bấm hoặc nhấn phím T để chuyển tầng`;
    }
  }
  const hasGlueTankAcc = Boolean(
    p.assetId === 'MCH_GLUE_SEMI_DUAL_01' ||
    p.assetId === 'MCH_GLUE_SEMI_SINGLE_01' ||
    p.traits?.supports_glue_tank_acc ||
    p.contract?.traits?.supports_glue_tank_acc
  );
  const eff = getEffectiveContract(p);
  const hasSmtFeederAcc = Boolean(
    p.assetId === 'MCH_PICK_PLACE_01' ||
    p.traits?.supports_smt_feeder_acc ||
    p.contract?.traits?.supports_smt_feeder_acc ||
    eff?.traits?.supports_smt_feeder_acc
  );
  const glueQuickBtn = document.getElementById('btnGlueTankQuick');
  if (glueQuickBtn) {
    glueQuickBtn.classList.toggle('hidden', !hasGlueTankAcc);
    glueQuickBtn.classList.toggle('active', Boolean(p.glueTankOn));
  }
  const isArchChuteBtn = isTrashChutePart(p);
  const accBtn = document.getElementById('btnAccessories');
  accBtn.classList.toggle('hidden', !(isConv || isOp || hasGlueTankAcc || hasSmtFeederAcc || isArchChuteBtn));
  if (isConv || isOp || hasGlueTankAcc || hasSmtFeederAcc || isArchChuteBtn) {
    const sp = accBtn.querySelector('span');
    if (sp) sp.textContent = isOp ? t('sel_btn_trays') : (isArchChuteBtn ? t('chute_btn_config') : t('accessories'));
    accBtn.title = isOp ? t('sel_btn_trays_tip') : (isArchChuteBtn ? t('chute_btn_config') : t('sel_btn_acc_tip'));
  }

  const isStopper = Boolean(eff.traits?.stopper || String(eff.asset_id || '').startsWith('LGC_STOPPER'));
  const stopperBtn = document.getElementById('btnToggleSelStopper');
  stopperBtn.classList.toggle('hidden', !isStopper);
  if (isStopper) {
    const engaged = simEngine.stopperStates.get(p.id);
    stopperBtn.querySelector('span').textContent = engaged ? t('sel_stopper_open') : t('sel_stopper_block');
  }

  const isLifter = isLifterPart(p);
  const lifterBtn = document.getElementById('btnToggleLifterMode');
  lifterBtn.classList.toggle('hidden', !isLifter);
  if (isLifter) {
    const mode = p.lifterMode || eff.traits?.lifter?.default_mode || 'down';
    lifterBtn.querySelector('span').textContent = mode === 'up' ? t('sel_lifter_up') : t('sel_lifter_down');
  }

  const isVeh = isVehiclePart(p);
  document.getElementById('btnEditVehPath').classList.toggle('hidden', !isVeh);
  document.getElementById('btnClearVehPath').classList.toggle('hidden', !(isVeh && p.waypoints?.length >= 2));

  if (p.assetId || p.isContractAsset || isConv) {
    const portN = eff.traits?.snap_ports?.length || 0;
    const slotN = eff.traits?.slots?.length || 0;
    const sensorOn = isConv
      ? normalizeAccessories(p.accessories, Boolean(p.assetId === 'CNV_JIG_RETURN_01' || eff.traits?.is_return_conveyor)).endSensor?.on
      : false;
    const simNodeClr = isConv ? simEngine.nodes.get(p.id) : null;
    const jigStreamTxt = simNodeClr?.isReturnConveyor
      ? (simNodeClr.jigStreamMode === 'inline'
          ? t('sel_jig_inline')
          : t('sel_jig_separate', { m: simNodeClr.jigLateralOffsetM }))
      : null;
    const partsTxt = [
      `<b>${_escRes(eff.asset_id)}</b>`,
      portN ? _escRes(t('sel_ports_n', { n: portN })) : null,
      slotN ? `${Number(slotN) || 0} slot` : null,
      eff.traits?.processor ? `${_escRes(eff.traits.processor.cycle_time_s)}s` : null,
      sensorOn ? _escRes(t('sel_end_sensor')) : null,
      jigStreamTxt ? _escRes(jigStreamTxt) : null,
      isVeh ? _escRes(p.waypoints?.length >= 2 ? t('sel_route_pts', { n: p.waypoints.length }) : t('sel_no_route')) : null
    ].filter(Boolean);
    cInfo.innerHTML = partsTxt.join(' · ');
    cInfo.classList.remove('hidden');
  } else {
    cInfo.classList.add('hidden');
  }

  const canStretch = isStretchableConveyor(p);
  const stretchRow = document.getElementById('selStretchRow');
  stretchRow.classList.toggle('hidden', !canStretch);
  if (canStretch) {
    const inpL = document.getElementById('inpQuickLenM');
    if (document.activeElement !== inpL) {
      inpL.value = (p.l / 1000).toFixed(2).replace(/\.?0+$/, '');
    }
    const inpW = document.getElementById('inpQuickWidM');
    if (document.activeElement !== inpW) {
      inpW.value = (p.w / 1000).toFixed(2).replace(/\.?0+$/, '');
    }
    const inpH = document.getElementById('inpQuickHeightM');
    const lblH = document.getElementById('lblQuickHeight');
    const isSlimAuxDeck = p.deckPos === 'upper' || p.deckPos === 'lower' || Boolean(p.upperDeck);
    const slopeM = getConveyorSlopeMetrics(p);
    const canSlope = supportsSlopedConveyorPart(p);
    if (lblH) {
      lblH.textContent = slopeM.isSloped ? t('conv_h_in') : t('conv_height_short');
    }
    if (inpH) {
      inpH.disabled = isSlimAuxDeck;
      if (document.activeElement !== inpH) {
        inpH.value = ((Number(p.h) || 800) / 1000).toFixed(2).replace(/\.?0+$/, '');
      }
    }
    const btnSlope = document.getElementById('btnToggleConvSlope');
    const wrapHEnd = document.getElementById('wrapQuickHeightEnd');
    const inpHEnd = document.getElementById('inpQuickHeightEndM');
    const lblDeg = document.getElementById('lblQuickSlopeDeg');
    if (btnSlope) {
      btnSlope.classList.toggle('hidden', !canSlope);
      btnSlope.classList.toggle('active', slopeM.isSloped);
    }
    if (wrapHEnd) {
      wrapHEnd.classList.toggle('hidden', !slopeM.isSloped);
    }
    if (inpHEnd && slopeM.isSloped && document.activeElement !== inpHEnd) {
      inpHEnd.value = (slopeM.hEndMm / 1000).toFixed(2).replace(/\.?0+$/, '');
    }
    if (lblDeg) {
      lblDeg.textContent = slopeM.isSloped
        ? `${slopeM.slopeDeg >= 0 ? '+' : ''}${Math.round(slopeM.slopeDeg)}°`
        : '';
    }
    const btnMatch = document.getElementById('btnMatchUpperChain');
    if (btnMatch) {
      const upperSpan = computeUpperChainSpan(p, store.factory.parts || []);
      btnMatch.classList.toggle('hidden', !upperSpan);
      if (upperSpan) {
        btnMatch.textContent = `📏 ${t('sel_btn_match_chain_m', { m: fmtM(upperSpan.l) })}`;
        btnMatch.title = t('sel_btn_match_chain_tip');
      }
    }
    const btnUpper = document.getElementById('btnSpawnUpperDeck');
    if (btnUpper) {
      const isLowRet = p.assetId === 'CNV_JIG_RETURN_01' || Boolean(p.traits?.is_return_conveyor);
      btnUpper.classList.toggle('hidden', isLowRet);
      const curDeck = p.deckPos || (p.upperDeck ? 'upper' : 'floor');
      btnUpper.textContent = curDeck === 'upper'
        ? `⬇ ${t('sel_btn_to_lower')}`
        : curDeck === 'lower'
          ? `⬇ ${t('sel_btn_to_floor')}`
          : `⇅ ${t('sel_btn_upper_deck')}`;
      btnUpper.title = t('sel_btn_upper_deck');
    }
  }

  // Nhập tay kích thước Dài × Rộng (Bàn) hoặc Dài × Rộng × Cao (Sản phẩm, Jig, Bàn bi lăn, Cửa sổ/Cửa đi)
  const dimMode = !canStretch ? getEditableSizeMode(p, eff) : null;
  const dimRow = document.getElementById('selDimRow');
  if (dimRow) {
    dimRow.classList.toggle('hidden', !dimMode);
    if (dimMode) {
      const inpDL = document.getElementById('inpDimLM');
      const inpDW = document.getElementById('inpDimWM');
      const inpDH = document.getElementById('inpDimHM');
      const inpDZ = document.getElementById('inpDimZM');
      const wrapH = document.getElementById('wrapDimH');
      const wrapZ = document.getElementById('wrapDimZ');
      if (document.activeElement !== inpDL) inpDL.value = (p.l / 1000).toFixed(2).replace(/\.?0+$/, '');
      if (document.activeElement !== inpDW) inpDW.value = (p.w / 1000).toFixed(2).replace(/\.?0+$/, '');
      if (wrapH) wrapH.classList.toggle('hidden', dimMode !== 'lwh');
      if (dimMode === 'lwh' && inpDH && document.activeElement !== inpDH) {
        inpDH.value = (p.h / 1000).toFixed(2).replace(/\.?0+$/, '');
      }
      const isWinSill = p.shape === 'window';
      if (wrapZ) wrapZ.classList.toggle('hidden', !isWinSill);
      if (isWinSill && inpDZ && document.activeElement !== inpDZ) {
        inpDZ.value = ((Number(p.z) || 0) / 1000).toFixed(2).replace(/\.?0+$/, '');
      }
    }
  }

  // Băng tải cong tham số: Góc cong (30°–180°), Bán kính R (m), Cao chân H (m), Bề rộng băng (m)
  const isCurved = isCurvedConveyorPart(p, eff);
  const curveRow = document.getElementById('selCurveRow');
  if (curveRow) {
    curveRow.classList.toggle('hidden', !isCurved);
    if (isCurved) {
      const cSpec = computeCurvedConveyorSpec(p);
      const inpAng = document.getElementById('inpCurveAngleDeg');
      const inpRad = document.getElementById('inpCurveRadiusM');
      const inpCH = document.getElementById('inpCurveHeightM');
      const inpBw = document.getElementById('inpCurveBeltW');
      if (document.activeElement !== inpAng) inpAng.value = String(Math.round(cSpec.angleDeg));
      if (document.activeElement !== inpRad) inpRad.value = cSpec.radiusM.toFixed(2).replace(/\.?0+$/, '');
      if (inpCH && document.activeElement !== inpCH) inpCH.value = ((Number(p.h) || 800) / 1000).toFixed(2).replace(/\.?0+$/, '');
      if (document.activeElement !== inpBw) inpBw.value = cSpec.beltW.toFixed(2).replace(/\.?0+$/, '');
      curveRow.querySelectorAll('[data-curve-angle]').forEach(btn => {
        btn.classList.toggle('active', Math.round(cSpec.angleDeg) === Number(btn.dataset.curveAngle));
      });
    }
  }

  // Hàng chỉnh chiều cao chân cho băng tải cố định L/W (Cổng gập, Bàn rẽ nhánh chữ T)
  const convHeightRow = document.getElementById('selConvHeightRow');
  if (convHeightRow) {
    const showFixedConvH = !canStretch && !dimMode && !isCurved && isAnyConveyorPart(p) && String(p.assetId || '').startsWith('CNV_');
    convHeightRow.classList.toggle('hidden', !showFixedConvH);
    if (showFixedConvH) {
      const inpFH = document.getElementById('inpFixedConvHM');
      const curHMm = Math.round(Number(p.h) || 800);
      if (inpFH && document.activeElement !== inpFH) {
        inpFH.value = (curHMm / 1000).toFixed(2).replace(/\.?0+$/, '');
      }
      convHeightRow.querySelectorAll('[data-conv-h-preset]').forEach(btn => {
        btn.classList.toggle('active', Math.abs(curHMm - Number(btn.dataset.convHPreset)) <= 10);
      });
    }
  }

  // Ô chọn nhanh Kiểu dáng cho Cầu thang (S1–S6), Lan can (R1–R6), Vách ngăn (P1–P6) và Cầu trượt xả rác (C1–C7)
  const isArchStair = isStairPart(p);
  const isArchRail = isRailingPart(p);
  const isArchPart = isPartitionPart(p);
  const isArchChute = isTrashChutePart(p);
  const showArchStyle = isArchStair || isArchRail || isArchPart || isArchChute;
  let archStyleRow = document.getElementById('selArchStyleRow');
  if (showArchStyle && !archStyleRow && singleBody) {
    archStyleRow = document.createElement('div');
    archStyleRow.id = 'selArchStyleRow';
    archStyleRow.className = 'sel-mini-row';
    archStyleRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11px;';
    archStyleRow.innerHTML = `<span id="lblArchStyle" style="opacity:.78;white-space:nowrap;"></span><select id="selArchStyle" style="flex:1;min-width:120px;padding:2px 6px;border-radius:6px;font-size:11px;border:1px solid rgba(148,163,184,0.45);background:rgba(255,255,255,0.88);color:#0f172a;"></select>`;
    singleBody.appendChild(archStyleRow);
    archStyleRow.querySelector('#selArchStyle')?.addEventListener('change', (ev) => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1) return;
      const target = curSel[0];
      const val = String(ev.target.value || '');
      store.snapshot();
      if (isStairPart(target)) {
        target.stairStyle = val;
      } else if (isRailingPart(target)) {
        target.railingStyle = val;
        if (val === 'gray_tile_parapet' && target.w < 130) target.w = 150;
        else if (val !== 'gray_tile_parapet' && target.w === 150) target.w = 80;
      } else if (isPartitionPart(target)) {
        target.partitionStyle = val;
        target.shape = val === 'glass_door' ? 'partition_door' : 'partition';
        if (val === 'low_cubicle' && target.h > 1700) target.h = 1400;
        else if (val !== 'low_cubicle' && target.h <= 1500) target.h = 2400;
      } else if (isTrashChutePart(target)) {
        target.chuteStyle = val;
        const sizePresets = {
          inclined_tube: { l: 2800, w: 1200, cut: true },
          vertical_duct: { l: 1200, w: 1200, cut: true },
          open_u_trough: { l: 3200, w: 1300, cut: true },
          spiral_chute: { l: 1800, w: 1800, cut: true },
          modular_hdpe: { l: 1300, w: 1300, cut: true },
          dual_sorted: { l: 1800, w: 1200, cut: true },
          exterior_wall: { l: 1400, w: 1100, cut: false },
          outdoor_round: { l: 4200, w: 1500, cut: false },
          outdoor_box: { l: 4400, w: 1600, cut: false },
          outdoor_canopy: { l: 4600, w: 1500, cut: false },
          outdoor_facade: { l: 3600, w: 1200, cut: false }
        };
        const sp = sizePresets[val];
        const hasCustomPath = Array.isArray(target.chutePath) && target.chutePath.length >= 2;
        if (sp && !hasCustomPath) {
          target.l = sp.l;
          target.w = sp.w;
          target.cutsUpperSlab = sp.cut;
        } else if (sp && isOutdoorChuteStyle(val)) {
          target.cutsUpperSlab = false;
        }
        if (accPanel && !accPanel.classList.contains('hidden')) {
          renderAccPanel(target);
        }
      }
      store.emit('geometry');
      updateSelToolbar();
    });
  }
  if (archStyleRow) {
    archStyleRow.classList.toggle('hidden', !showArchStyle);
    if (showArchStyle) {
      const lbl = archStyleRow.querySelector('#lblArchStyle');
      const selEl = archStyleRow.querySelector('#selArchStyle');
      if (lbl) lbl.textContent = t('prop_arch_style');
      if (selEl) {
        const optsList = isArchStair
          ? [
              ['light_gray_tile', t('style_stair_tile')],
              ['steel_industrial', t('style_stair_steel')],
              ['concrete_nosing', t('style_stair_concrete')],
              ['glass_inox', t('style_stair_glass')],
              ['cleanroom_esd', t('style_stair_esd')],
              ['open_galvanized', t('style_stair_galv')]
            ]
          : isArchRail
            ? [
                ['yellow_steel', t('style_rail_yellow')],
                ['inox_3bar', t('style_rail_inox')],
                ['glass_inox', t('style_rail_glass')],
                ['gray_tile_parapet', t('style_rail_parapet')],
                ['wire_mesh', t('style_rail_mesh')],
                ['hazard_stripe', t('style_rail_hazard')]
              ]
            : isArchChute
              ? [
                  ['outdoor_round', t('style_chute_out_round')],
                  ['outdoor_box', t('style_chute_out_box')],
                  ['outdoor_canopy', t('style_chute_out_canopy')],
                  ['outdoor_facade', t('style_chute_out_facade')],
                  ['inclined_tube', t('style_chute_inclined')],
                  ['vertical_duct', t('style_chute_vertical')],
                  ['open_u_trough', t('style_chute_u_trough')],
                  ['spiral_chute', t('style_chute_spiral')],
                  ['modular_hdpe', t('style_chute_hdpe')],
                  ['dual_sorted', t('style_chute_dual')],
                  ['exterior_wall', t('style_chute_exterior')]
                ]
              : [
                  ['full_glass', t('style_part_glass')],
                  ['half_panel_glass', t('style_part_half')],
                  ['low_cubicle', t('style_part_cubicle')],
                  ['glass_door', t('style_part_door')],
                  ['cleanroom_panel', t('style_part_cleanroom')],
                  ['solid_acoustic', t('style_part_acoustic')]
                ];
        const kindTag = isArchStair ? 'stair' : (isArchRail ? 'rail' : (isArchChute ? 'chute' : 'part'));
        const curVal = isArchStair
          ? (p.stairStyle || 'steel_industrial')
          : isArchRail
            ? (p.railingStyle || 'yellow_steel')
            : isArchChute
              ? (p.chuteStyle || 'inclined_tube')
              : (p.shape === 'partition_door' ? 'glass_door' : (p.partitionStyle || 'full_glass'));
        if (selEl.dataset.archKind !== kindTag || selEl.options.length !== optsList.length) {
          selEl.dataset.archKind = kindTag;
          selEl.innerHTML = optsList.map(([v, label]) => `<option value="${_escRes(v)}">${_escRes(label)}</option>`).join('');
        }
        if (document.activeElement !== selEl && selEl.value !== curVal) {
          selEl.value = curVal;
        }
      }
    }
  }

  // Chọn nhanh Kiểu thân / vỏ cho Băng tải (Vỏ kín đầu chuyền, Vỏ hở HMI, Con lăn côn, Máng xích) & Bàn Test (Sáng / Tối)
  const bodyStyleOpts = getBodyStyleOptionsForPart(p);
  const showBodyStyle = Array.isArray(bodyStyleOpts) && bodyStyleOpts.length > 0;
  let bodyStyleRow = document.getElementById('selBodyStyleRow');
  if (showBodyStyle && !bodyStyleRow && singleBody) {
    bodyStyleRow = document.createElement('div');
    bodyStyleRow.id = 'selBodyStyleRow';
    bodyStyleRow.className = 'sel-mini-row';
    bodyStyleRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11px;';
    bodyStyleRow.innerHTML = `<span id="lblBodyStyle" style="opacity:.78;white-space:nowrap;"></span><select id="selBodyStyle" style="flex:1;min-width:128px;padding:2px 6px;border-radius:6px;font-size:11px;border:1px solid rgba(148,163,184,0.45);background:rgba(255,255,255,0.88);color:#0f172a;"></select>`;
    singleBody.appendChild(bodyStyleRow);
    bodyStyleRow.querySelector('#selBodyStyle')?.addEventListener('change', (ev) => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1) return;
      const target = curSel[0];
      const val = String(ev.target.value || 'default').trim();
      store.snapshot();
      if (!val || val === 'default') delete target.bodyStyle;
      else {
        target.bodyStyle = val;
        if (val === 'enclosure_closed' || val === 'enclosure_open_hmi' || val === 'chain_track') {
          delete target.hEnd;
        }
      }
      store.emit('geometry');
      if (isAnyConveyorPart(target) && (workspaceMode === 'sim' || simEngine.simTime > 0)) {
        simEngine.rebuildNetwork();
      }
      updateSelToolbar();
    });
  }
  if (bodyStyleRow) {
    bodyStyleRow.classList.toggle('hidden', !showBodyStyle);
    if (showBodyStyle) {
      const lbl = bodyStyleRow.querySelector('#lblBodyStyle');
      const selEl = bodyStyleRow.querySelector('#selBodyStyle');
      if (lbl) lbl.textContent = t('prop_body_style');
      if (selEl) {
        const sig = bodyStyleOpts.map(o => `${o.value}:${t(o.i18nKey)}`).join('|');
        if (selEl.dataset.styleSig !== sig) {
          selEl.dataset.styleSig = sig;
          selEl.innerHTML = bodyStyleOpts
            .map(o => `<option value="${_escRes(o.value)}">${_escRes(t(o.i18nKey))}</option>`)
            .join('');
        }
        const curStyle = p.bodyStyle || 'default';
        if (document.activeElement !== selEl && selEl.value !== curStyle) {
          selEl.value = curStyle;
        }
      }
    }
  }

  // Cao độ chân Z (m) + Trụ thép kê chân tự động (mặc định BẬT khi Z > 0) cho máy & thiết bị đặt sàn
  const showElevRiser = supportsAutoRiserPillars(p);
  let elevRiserRow = document.getElementById('selElevRiserRow');
  if (showElevRiser && !elevRiserRow && singleBody) {
    elevRiserRow = document.createElement('div');
    elevRiserRow.id = 'selElevRiserRow';
    elevRiserRow.className = 'sel-mini-row';
    elevRiserRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11px;';
    elevRiserRow.innerHTML = `
      <span id="lblEquipElevZ" style="opacity:.78;white-space:nowrap;"></span>
      <input type="number" id="inpEquipElevZM" step="0.05" min="0" max="4" style="width:62px;padding:2px 5px;border-radius:6px;font-size:11px;border:1px solid rgba(148,163,184,0.45);background:rgba(255,255,255,0.88);color:#0f172a;" />
      <span style="opacity:.65;">m</span>
      <button type="button" id="btnToggleRiserPillars" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
    `;
    singleBody.appendChild(elevRiserRow);
    elevRiserRow.querySelector('#inpEquipElevZM')?.addEventListener('change', (ev) => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1) return;
      const target = curSel[0];
      const raw = parseFloat(String(ev.target.value).replace(',', '.'));
      if (Number.isNaN(raw) || raw < 0) return;
      const mm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
      const nextZ = Math.max(0, Math.min(4000, mm));
      store.updatePart(target.id, { z: nextZ }, true);
      updateSelToolbar();
    });
    elevRiserRow.querySelector('#btnToggleRiserPillars')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1) return;
      const target = curSel[0];
      const curOn = target.autoRiserPillars !== false;
      store.updatePart(target.id, { autoRiserPillars: !curOn }, true);
      updateSelToolbar();
    });
  }
  if (elevRiserRow) {
    elevRiserRow.classList.toggle('hidden', !showElevRiser);
    if (showElevRiser) {
      const lblZ = elevRiserRow.querySelector('#lblEquipElevZ');
      const inpZ = elevRiserRow.querySelector('#inpEquipElevZM');
      const btnRiser = elevRiserRow.querySelector('#btnToggleRiserPillars');
      const curZMm = Math.max(0, Math.round(Number(p.z) || 0));
      if (lblZ) lblZ.textContent = t('prop_elev_z');
      if (inpZ && document.activeElement !== inpZ) {
        inpZ.value = (curZMm / 1000).toFixed(2).replace(/\.?0+$/, '');
      }
      if (btnRiser) {
        const hasElev = curZMm >= 20;
        const riserOn = p.autoRiserPillars !== false;
        btnRiser.classList.toggle('hidden', !hasElev);
        btnRiser.classList.toggle('active', hasElev && riserOn);
        btnRiser.textContent = `${t('prop_auto_riser')}: ${riserOn ? 'ON' : 'OFF'}`;
      }
    }
  }

  // Điều khiển nối xuyên nhiều tầng + xoay hướng nạp/xả + khoét sàn + thùng đón cho Cầu trượt xả rác (C1–C7)
  let chuteCtrlRow = document.getElementById('selChuteCtrlRow');
  if (isArchChute && !chuteCtrlRow && singleBody) {
    chuteCtrlRow = document.createElement('div');
    chuteCtrlRow.id = 'selChuteCtrlRow';
    chuteCtrlRow.className = 'sel-mini-row';
    chuteCtrlRow.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-top:4px;font-size:11px;';
    chuteCtrlRow.innerHTML = `
      <button type="button" id="btnChuteDropTest" class="mini-btn" style="padding:2px 8px;font-size:11px;font-weight:700;border-radius:6px;cursor:pointer;background:#0f766e;color:#ffffff;border:1px solid #0d9488;"></button>
      <button type="button" id="btnChuteUnjam" class="mini-btn hidden" style="padding:2px 8px;font-size:11px;font-weight:700;border-radius:6px;cursor:pointer;background:#dc2626;color:#ffffff;border:1px solid #ef4444;"></button>
      <button type="button" id="btnChuteXray" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
      <span id="lblChuteTopLv" style="opacity:.78;white-space:nowrap;"></span>
      <select id="selChuteTopLv" style="padding:2px 6px;border-radius:6px;font-size:11px;border:1px solid rgba(148,163,184,0.45);background:rgba(255,255,255,0.88);color:#0f172a;"></select>
      <button type="button" id="btnChuteIntakeDir" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
      <button type="button" id="btnChuteDischargeDir" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
      <button type="button" id="btnChuteCutSlab" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
      <button type="button" id="btnChuteCatchBin" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
      <button type="button" id="btnChuteDrawPath" class="mini-btn" style="padding:2px 7px;font-size:11px;border-radius:6px;cursor:pointer;"></button>
    `;
    singleBody.appendChild(chuteCtrlRow);
    chuteCtrlRow.querySelector('#btnChuteDropTest')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      simEngine.triggerChuteTestDrop?.(curSel[0].id);
      setTimeout(() => updateSelToolbar(), 160);
    });
    chuteCtrlRow.querySelector('#btnChuteUnjam')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      simEngine.clearChuteDrops?.(curSel[0].id);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteXray')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      store.updatePart(curSel[0].id, { chuteXray: !curSel[0].chuteXray }, true);
      updateSelToolbar();
      if (accPanel && !accPanel.classList.contains('hidden')) {
        const fresh = store.factory.parts.find(x => x.id === curSel[0].id);
        if (fresh) renderAccPanel(fresh);
      }
    });
    chuteCtrlRow.querySelector('#selChuteTopLv')?.addEventListener('change', (ev) => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      const val = String(ev.target.value || '');
      store.updatePart(curSel[0].id, { targetLevelId: val || null }, true);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteIntakeDir')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      const nextDeg = (((Number(curSel[0].intakeDirDeg) || 0) + 90) % 360 + 360) % 360;
      store.updatePart(curSel[0].id, { intakeDirDeg: nextDeg }, true);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteDischargeDir')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      const nextDeg = (((Number(curSel[0].dischargeDirDeg) || 0) + 90) % 360 + 360) % 360;
      store.updatePart(curSel[0].id, { dischargeDirDeg: nextDeg }, true);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteCutSlab')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      const cur = curSel[0].cutsUpperSlab !== false;
      store.updatePart(curSel[0].id, { cutsUpperSlab: !cur }, true);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteCatchBin')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      const cur = curSel[0].hasCatchBin !== false;
      store.updatePart(curSel[0].id, { hasCatchBin: !cur }, true);
      updateSelToolbar();
    });
    chuteCtrlRow.querySelector('#btnChuteDrawPath')?.addEventListener('click', () => {
      const curSel = store.getSelectedParts();
      if (curSel.length !== 1 || !isTrashChutePart(curSel[0])) return;
      startChutePathDraft(curSel[0]);
    });
  }
  if (chuteCtrlRow) {
    chuteCtrlRow.classList.toggle('hidden', !isArchChute);
    if (isArchChute) {
      const btnDrop = chuteCtrlRow.querySelector('#btnChuteDropTest');
      const btnUnjam = chuteCtrlRow.querySelector('#btnChuteUnjam');
      const btnXray = chuteCtrlRow.querySelector('#btnChuteXray');
      const lblTop = chuteCtrlRow.querySelector('#lblChuteTopLv');
      const selTop = chuteCtrlRow.querySelector('#selChuteTopLv');
      const btnIn = chuteCtrlRow.querySelector('#btnChuteIntakeDir');
      const btnOut = chuteCtrlRow.querySelector('#btnChuteDischargeDir');
      const btnCut = chuteCtrlRow.querySelector('#btnChuteCutSlab');
      const btnBin = chuteCtrlRow.querySelector('#btnChuteCatchBin');
      const btnDraw = chuteCtrlRow.querySelector('#btnChuteDrawPath');
      if (btnDrop) btnDrop.textContent = `▶ ${t('chute_sim_drop')}`;
      if (btnUnjam) {
        const jamCnt = simEngine.getChuteJamCount?.(p.id) || 0;
        btnUnjam.classList.toggle('hidden', jamCnt <= 0);
        if (jamCnt > 0) btnUnjam.textContent = `↺ ${t('chute_btn_unjam')} (${jamCnt})`;
      }
      if (btnXray) {
        const xrayOn = Boolean(p.chuteXray);
        btnXray.textContent = `👁 ${t('chute_sim_xray')}: ${xrayOn ? 'ON' : 'OFF'}`;
        btnXray.classList.toggle('active', xrayOn);
      }
      if (lblTop) lblTop.textContent = t('prop_chute_top_level');
      if (selTop) {
        const sortedLvs = [...(store.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
        const baseLv = sortedLvs.find(l => l.id === (p.levelId || 'lv-1')) || sortedLvs[0];
        const baseElev = (Number(baseLv?.elevation) || 0) + (Number(p.z) || 0);
        const higherLvs = sortedLvs.filter(l => (Number(l.elevation) || 0) > baseElev + 400);
        const optsHtml = `<option value="">${_escRes(t('chute_single_floor'))}</option>` +
          higherLvs.map((l, idx) => {
            const lvNum = sortedLvs.findIndex(x => x.id === l.id) + 1;
            const spanM = (((Number(l.elevation) || 0) - baseElev) / 1000).toFixed(1).replace(/\.0$/, '');
            return `<option value="${_escRes(l.id)}">→ T${lvNum} · ${_escRes(localizeLevelName(l.name))} (${spanM}m)</option>`;
          }).join('');
        if (selTop.innerHTML !== optsHtml) selTop.innerHTML = optsHtml;
        if (document.activeElement !== selTop) selTop.value = p.targetLevelId || '';
      }
      const inDeg = (((Number(p.intakeDirDeg) || 0) % 360) + 360) % 360;
      const outDeg = (((Number(p.dischargeDirDeg) || 0) % 360) + 360) % 360;
      if (btnIn) btnIn.textContent = `↻ ${t('prop_chute_intake_dir')} ${inDeg}°`;
      if (btnOut) btnOut.textContent = `↻ ${t('prop_chute_discharge_dir')} ${outDeg}°`;
      const cutOn = p.cutsUpperSlab !== false;
      const binOn = p.hasCatchBin !== false;
      if (btnCut) {
        btnCut.textContent = `${t('prop_chute_cut_slab')}: ${cutOn ? 'ON' : 'OFF'}`;
        btnCut.classList.toggle('active', cutOn);
      }
      if (btnBin) {
        btnBin.textContent = `${t('prop_chute_catch_bin')}: ${binOn ? 'ON' : 'OFF'}`;
        btnBin.classList.toggle('active', binOn);
      }
      if (btnDraw) {
        const hasPath = Array.isArray(p.chutePath) && p.chutePath.length >= 2;
        btnDraw.textContent = `✎ ${hasPath ? t('chute_btn_redraw_path') : t('chute_btn_draw_path')}`;
        btnDraw.classList.toggle('active', hasPath);
      }
    }
  }

  // Thiết bị Bán tự động (MCH_*, STN_SOLDER_HAND_01) & Xe đẩy tay 1 mặt (VEH_FLAT_DOLLY_01): Gán link OP!
  const isOpDolly = isOperatorPushedVehicle(p, eff);
  const canSemiAuto = Boolean(
    isOpDolly ||
    isSemiAutoMachinePart(p, eff) ||
    (String(eff.asset_id || '').startsWith('MCH_') && !eff.traits?.auto_input && String(eff.asset_id || '') !== 'MCH_UNLOADER_OUT_01')
  );
  const semiRow = document.getElementById('selSemiAutoRow');
  if (semiRow) {
    semiRow.classList.toggle('hidden', !canSemiAuto);
    if (canSemiAuto) {
      const btnSemi = document.getElementById('btnToggleSemiAuto');
      const selOp = document.getElementById('selMachineOpLink');
      const lblSt = document.getElementById('lblMachineOpStatus');
      const semiOn = isOpDolly ? true : isSemiAutoMachinePart(p, eff);
      if (btnSemi) {
        btnSemi.classList.toggle('hidden', isOpDolly);
        btnSemi.classList.toggle('on', semiOn);
        btnSemi.textContent = semiOn ? t('sel_semi_on') : t('sel_semi_off');
      }
      if (selOp) {
        selOp.classList.toggle('hidden', !semiOn);
        const allOps = (store.factory.parts || []).filter(x => isOperatorPart(x) && (x.levelId || 'lv-1') === (p.levelId || 'lv-1'));
        const curLinked = p.linkedOpId || '';
        const optsHtml = `<option value="">${_escRes(isOpDolly ? t('sel_pick_op_push') : t('sel_pick_op_run'))}</option>` +
          allOps.map(op => {
            const roleTag = op.opRole === 'input' ? 'IN' : op.opRole === 'output' ? 'OUT' : op.opRole === 'packing' ? 'PACK' : (op.stationCode || 'OP');
            return `<option value="${_escRes(op.id)}" ${op.id === curLinked ? 'selected' : ''}>${_escRes(op.name)} (${_escRes(roleTag)})</option>`;
          }).join('');
        if (selOp.innerHTML !== optsHtml) selOp.innerHTML = optsHtml;
        selOp.value = curLinked;
      }
      if (lblSt) {
        const linkedOp = (store.factory.parts || []).find(x => x.id === p.linkedOpId);
        if (!semiOn) {
          lblSt.textContent = t('sel_auto_run');
          lblSt.className = 'op-flow-pill output';
        } else if (linkedOp) {
          const opTag = linkedOp.opRole === 'input' ? 'IN' : linkedOp.opRole === 'output' ? 'OUT' : (linkedOp.stationCode || 'OP');
          lblSt.textContent = isOpDolly ? t('sel_op_push_ok', { tag: opTag }) : t('sel_op_run_ok', { tag: opTag });
          lblSt.className = 'op-flow-pill output';
        } else {
          lblSt.textContent = isOpDolly ? t('sel_wait_op_push') : t('sel_wait_op_assign');
          lblSt.className = 'op-flow-pill test';
        }
      }
    }
  }

  // Ẩn nút prompt "Cỡ" thừa khi đã có ô nhập Dài×Rộng / Góc cong trực tiếp
  const btnSizePrompt = selToolbar.querySelector('[data-act="size"]');
  if (btnSizePrompt) btnSizePrompt.classList.toggle('hidden', Boolean(canStretch || dimMode || isCurved));

  const isDedicatedLoaderOrMachine = Boolean(eff.traits?.auto_input || String(eff.asset_id || '').startsWith('MCH_'));
  const isManualConv = isManualPushConveyor(p, eff);
  const hasSpeed = isAnyConveyorPart(p) && !isLifter && !isStopper && !isDedicatedLoaderOrMachine && !isManualConv;
  const speedRow = document.getElementById('selSpeedRow');
  speedRow.classList.toggle('hidden', !hasSpeed);
  if (isManualConv && cInfo && !cInfo.classList.contains('hidden')) {
    cInfo.innerHTML += ` · ${_escRes(t('sel_manual_push_tag'))}`;
  }
  if (hasSpeed) {
    const simNode = simEngine.nodes.get(p.id);
    const livePitch = simNode ? simEngine._getLivePitch(simNode) : getConveyorPitchSpec(p, eff.traits);
    const inpSec = document.getElementById('inpConvPitchSec');
    const inpCm = document.getElementById('inpConvPitchCm');
    if (document.activeElement !== inpSec) {
      inpSec.value = livePitch.pitchSec.toFixed(1).replace(/\.0$/, '');
    }
    if (document.activeElement !== inpCm) {
      inpCm.value = String(Math.round(livePitch.pitchCm));
    }
    const isSynced = Boolean(eff.traits?.is_return_conveyor && !(Number(p.pitchSec) > 0) && !(Number(p.speedM_s) > 0));
    document.getElementById('lblConvSpeedInfo').textContent = `${isSynced ? t('sel_synced_upper') : ''}${livePitch.speedM_s.toFixed(2)} m/s`;
  }

  const opRow = document.getElementById('selOpRow');
  opRow.classList.toggle('hidden', !isOp);
  if (isOp) {
    const role = p.opRole || 'station';
    const selRole = document.getElementById('selOpRole');
    const inpSt = document.getElementById('inpOpStation');
    const inpCt = document.getElementById('inpOpCt');
    const flowPill = document.getElementById('lblOpFlow');
    const btnSeat = document.getElementById('btnOpSeatToggle');
    const btnUseJig = document.getElementById('btnOpUseJig');
    const btnRelJig = document.getElementById('btnOpReleaseJig');
    const ct = Number(p.cycleTimeSec || eff.traits?.operator?.cycle_time_s || 2.4);

    if (document.activeElement !== selRole) selRole.value = role;
    inpSt.classList.toggle('hidden', role === 'output' || role === 'input' || role === 'packing');
    const isOpSeatedUi = Boolean(p.seated || p.seatPartId || p.assetId === 'OPR_OPERATOR_SEATED_01');
    if (btnSeat) {
      btnSeat.classList.toggle('on', isOpSeatedUi);
      btnSeat.innerHTML = isOpSeatedUi
        ? `${iconSvg('user', 'ico sm')} ${_escRes(t('sel_seated_on'))}`
        : `${iconSvg('user', 'ico sm')} ${_escRes(t('sel_seated_off'))}`;
    }
    btnUseJig.classList.toggle('hidden', role !== 'input');
    btnRelJig.classList.toggle('hidden', role === 'input' || role === 'packing');
    btnUseJig.classList.toggle('on', Boolean(p.useJig));
    btnUseJig.innerHTML = p.useJig ? `${iconSvg('wrench', 'ico sm')} ${_escRes(t('sel_jig_on'))}` : `${iconSvg('wrench', 'ico sm')} ${_escRes(t('sel_jig_off'))}`;
    btnRelJig.classList.toggle('on', Boolean(p.releaseJig));
    btnRelJig.innerHTML = p.releaseJig ? `${iconSvg('wrench', 'ico sm')} ${_escRes(t('sel_rel_jig_on'))}` : `${iconSvg('wrench', 'ico sm')} ${_escRes(t('sel_rel_jig_off'))}`;

    const streamIdxForUi = buildInputStreamsIndex(store.factory.parts || [], store.factory.floorMarkings || []);
    const opStreamInfo = streamIdxForUi.resolvePartStream(p);
    const opLineKey = opStreamInfo?.simLineKey || '';
    const opStreamKey = opStreamInfo?.streamKey || opLineKey;
    const routing = getRoutingForLine(store.factory, opStreamKey);
    const escLineCode = _escRes(opStreamInfo?.lineCode || '');
    const escStreamCode = _escRes(opStreamInfo?.streamCode || '');
    const lineTagHtml = opStreamInfo?.isMultiStream && opStreamInfo?.streamCode
      ? `[${opStreamInfo.simLineKey ? `${escLineCode}·` : ''}${escStreamCode}] `
      : (opStreamInfo?.simLineKey && opStreamInfo?.lineCode ? `[${escLineCode}] ` : '');
    const inpStream = document.getElementById('inpOpStream');
    if (inpStream) {
      if (document.activeElement !== inpStream) inpStream.value = p.flowStream || '';
      inpStream.placeholder = opStreamInfo?.streamCode || t('stream_ph');
    }
    const simOp = simEngine.operators.find(o => o.part.id === p.id);
    flowPill.classList.remove('output', 'input', 'test');
    if (role === 'packing') {
      flowPill.innerHTML = `${iconSvg('box', 'ico sm')} ${lineTagHtml}${_escRes(t('flow_pack_pallet'))}`;
      flowPill.classList.add('output');
    } else if (role === 'output') {
      const finalLbl = getFinalRoutingLabel(routing, opStreamKey);
      flowPill.innerHTML = `${iconSvg('box', 'ico sm')} ${lineTagHtml}${_escRes(t('flow_recv_lbl', { lbl: finalLbl }))}`;
      flowPill.classList.add('output');
    } else if (role === 'input') {
      const initLbl = String(routing.initialLabel || 'A0').trim() || 'A0';
      const escInitLbl = _escRes(initLbl);
      flowPill.innerHTML = p.useJig
        ? `${iconSvg('download', 'ico sm')} ${lineTagHtml}"${escInitLbl}" + Jig`
        : `${iconSvg('download', 'ico sm')} ${lineTagHtml}${_escRes(t('flow_feed_lbl', { lbl: initLbl }))}`;
      flowPill.classList.add('input');
    } else if (role === 'test') {
      const tCode = String(p.stationCode || 'T1').trim() || 'T1';
      const escTCode = _escRes(tCode);
      if (document.activeElement !== inpSt) inpSt.value = tCode;
      const rule = resolveOpRoutingRule(routing, tCode, opStreamKey);
      const xfer = p.releaseJig
        ? _escRes(t('flow_sfx_drop_jig'))
        : simOp?.isAutoLifterUnloader
          ? _escRes(t('flow_sfx_transfer'))
          : '';
      flowPill.innerHTML = rule.matched
        ? `${iconSvg('flask', 'ico sm')} ${lineTagHtml}${_escRes(rule.inputStage)} → ${_escRes(rule.outputStage)}${rule.ngOutputStage ? ` / ${_escRes(rule.ngOutputStage)}` : ''} (${escTCode})${xfer}`
        : `${iconSvg('alert', 'ico sm')} ${lineTagHtml}${_escRes(t('flow_unlinked_code', { code: tCode }))}`;
      flowPill.classList.add('test');
    } else {
      const sCode = String(p.stationCode || 'A1').trim() || 'A1';
      if (document.activeElement !== inpSt) inpSt.value = sCode;
      const rule = resolveOpRoutingRule(routing, sCode, opStreamKey);
      const xfer = p.releaseJig
        ? _escRes(t('flow_sfx_drop_jig'))
        : simOp?.isAutoLifterUnloader
          ? _escRes(t('flow_sfx_transfer'))
          : '';
      flowPill.innerHTML = rule.matched
        ? `${lineTagHtml}${_escRes(rule.inputStage)} → ${_escRes(rule.outputStage)}${xfer}`
        : `${iconSvg('alert', 'ico sm')} ${lineTagHtml}${_escRes(t('flow_unlinked_code', { code: sCode }))}`;
    }
    if (document.activeElement !== inpCt) inpCt.value = ct.toFixed(1).replace(/\.0$/, '');
    const inpEff = document.getElementById('inpOpEff');
    const inpFail = document.getElementById('inpOpFail');
    const effVal = Number(p.efficiencyPct ?? 100);
    const failVal = Number(p.failRatePct ?? 0);
    if (inpEff && document.activeElement !== inpEff) inpEff.value = String(Math.round(effVal));
    if (inpFail && document.activeElement !== inpFail) inpFail.value = String(Math.round(failVal * 10) / 10);
    const inpPick = document.getElementById('inpOpPickTime');
    const inpPlace = document.getElementById('inpOpPlaceTime');
    const pickSec = Number(p.pickTimeSec ?? eff.traits?.operator?.pick_time_s ?? 1.0);
    const placeSec = Number(p.placeTimeSec ?? eff.traits?.operator?.place_time_s ?? 1.0);
    if (document.activeElement !== inpPick) inpPick.value = pickSec.toFixed(1).replace(/\.0$/, '');
    if (document.activeElement !== inpPlace) inpPlace.value = placeSec.toFixed(1).replace(/\.0$/, '');
  }

  const canCapacityFeed = isCapacityFeederPart(p);
  const inputRow = document.getElementById('selInputRow');
  inputRow.classList.toggle('hidden', !canCapacityFeed);
  if (canCapacityFeed) {
    const inpSec = document.getElementById('inpAutoInputSec');
    const inpInStream = document.getElementById('inpAutoInputStream');
    const btnAutoJig = document.getElementById('btnAutoUseJig');
    const defInSec = Number(p.inputCycleSec || eff.traits?.auto_input?.cycle_time_s || 2.5);
    btnAutoJig.classList.toggle('on', Boolean(p.useJig));
    btnAutoJig.innerHTML = p.useJig ? `${iconSvg('wrench', 'ico sm')} Jig: On` : `${iconSvg('wrench', 'ico sm')} Jig: Off`;
    if (document.activeElement !== inpSec) {
      inpSec.value = String(defInSec).replace(/\.0$/, '');
    }
    if (inpInStream && document.activeElement !== inpInStream) {
      inpInStream.value = p.flowStream || '';
    }
  }

  const isContainer = (isContainerCapablePart(p) || isUnderrideLiftablePart(p)) && !isVeh;
  const cntRow = document.getElementById('selContainerRow');
  cntRow.classList.toggle('hidden', !isContainer);
  if (isContainer) {
    const inpFlow = document.getElementById('inpContainerFlowLabel');
    const selKind = document.getElementById('selContainerKind');
    const inpCap = document.getElementById('inpContainerCap');
    const lblFill = document.getElementById('lblContainerFill');
    const cap = Math.max(1, Math.round(Number(p.capacity) || getDefaultContainerCapacity(p)));
    const liveCnt = simEngine.containers.get(p.id);
    if (inpFlow && document.activeElement !== inpFlow) inpFlow.value = p.flowLabel || '';
    if (document.activeElement !== selKind) selKind.value = p.containerKind || 'auto';
    if (document.activeElement !== inpCap) inpCap.value = String(cap);
    lblFill.textContent = formatLiveContainerFillText(p, liveCnt);
  }

  const vehRow = document.getElementById('selVehicleRow');
  if (vehRow) {
    vehRow.classList.toggle('hidden', !isVeh);
    if (isVeh) {
      const selVMode = document.getElementById('selVehMode');
      const inpVLbl = document.getElementById('inpVehFlowLabel');
      const inpVSpd = document.getElementById('inpVehSpeed');
      const inpVLoad = document.getElementById('inpVehLoadSec');
      const curMode = p.vehMode || (p.waypoints?.length >= 2 ? 'manual' : 'auto_flow');
      const curSpd = Number(p.vehSpeedM_s ?? eff.traits?.locomotion?.speed_m_s ?? 1.2);
      const curLoad = Number(p.vehLoadSec ?? eff.traits?.locomotion?.load_time_s ?? 2.5);
      if (document.activeElement !== selVMode) selVMode.value = curMode;
      if (document.activeElement !== inpVLbl) inpVLbl.value = p.flowLabel || '';
      if (document.activeElement !== inpVSpd) inpVSpd.value = curSpd.toFixed(2).replace(/\.?0+$/, '');
      if (document.activeElement !== inpVLoad) inpVLoad.value = curLoad.toFixed(1).replace(/\.0$/, '');
    }
  }

  const isElev = isElevatorPart(p, eff);
  const elevRow = document.getElementById('selElevatorRow');
  if (elevRow) {
    elevRow.classList.toggle('hidden', !isElev);
    if (isElev) {
      const inpELbl = document.getElementById('inpElevFlowLabel');
      const selETgt = document.getElementById('selElevTargetLevel');
      const btnEAdd = document.getElementById('btnElevAddUpperLevel');
      const inpESpd = document.getElementById('inpElevSpeed');
      const inpEDoor = document.getElementById('inpElevDoorSec');
      const curCode = String(p.flowLabel || 'E1').trim() || 'E1';
      const curSpd = Math.max(0.2, Math.min(4.0, Number(p.elevSpeedM_s ?? eff.traits?.elevator?.speed_m_s ?? 0.9) || 0.9));
      const curDoor = Math.max(0.2, Math.min(30.0, Number(p.elevDoorSec ?? eff.traits?.elevator?.door_time_s ?? 1.0) || 1.0));
      if (inpELbl && document.activeElement !== inpELbl) inpELbl.value = curCode;
      if (inpESpd && document.activeElement !== inpESpd) inpESpd.value = curSpd.toFixed(2).replace(/\.?0+$/, '');
      if (inpEDoor && document.activeElement !== inpEDoor) inpEDoor.value = curDoor.toFixed(2).replace(/\.?0+$/, '');
      const levelsAsc = [...(store.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
      const pLvId = p.levelId || levelsAsc[0]?.id || 'lv-1';
      const otherLevels = levelsAsc.filter(lv => lv.id !== pLvId);
      const resolved = store.resolveElevatorLevels(p);
      if (selETgt) {
        selETgt.classList.toggle('hidden', otherLevels.length === 0);
        if (otherLevels.length > 0 && document.activeElement !== selETgt) {
          const curTarget = resolved?.toLevel?.id || otherLevels[0].id;
          const optsHtml = otherLevels.map(lv => {
            const idx = levelsAsc.findIndex(x => x.id === lv.id) + 1;
            const disp = `${formatLevelShortTag(idx)} · ${localizeLevelName(lv.name)} (+${fmtM(lv.elevation || 0)}m)`;
            return `<option value="${_escRes(lv.id)}"${lv.id === curTarget ? ' selected' : ''}>${_escRes(disp)}</option>`;
          }).join('');
          if (selETgt.innerHTML !== optsHtml) selETgt.innerHTML = optsHtml;
          selETgt.value = curTarget;
        }
      }
      if (btnEAdd) {
        btnEAdd.classList.toggle('hidden', otherLevels.length > 0);
      }
    }
  }

  const isCrowd = isCrowdGroupPart(p, eff);
  const crowdRow = document.getElementById('selCrowdRow');
  if (crowdRow) {
    crowdRow.classList.toggle('hidden', !isCrowd);
    if (isCrowd) {
      const inpCCode = document.getElementById('inpCrowdCode');
      const inpCCount = document.getElementById('inpCrowdCount');
      const inpCSpd = document.getElementById('inpCrowdSpeed');
      const inpCGap = document.getElementById('inpCrowdGap');
      const btnCLoop = document.getElementById('btnCrowdLoop');
      const cCode = String(p.crowdCode || p.flowLabel || 'G1').trim();
      const cCnt = Math.max(1, Math.min(120, Math.round(Number(p.crowdCount ?? eff.traits?.crowd_group?.default_count ?? 8) || 8)));
      const cSpd = Math.max(0.3, Math.min(3.5, Number(p.crowdSpeedM_s ?? eff.traits?.crowd_group?.speed_m_s ?? 1.15) || 1.15));
      const cGap = Math.max(0.15, Math.min(15, Number(p.crowdGapSec ?? eff.traits?.crowd_group?.spawn_gap_s ?? 0.85) || 0.85));
      if (inpCCode && document.activeElement !== inpCCode) inpCCode.value = cCode;
      if (inpCCount && document.activeElement !== inpCCount) inpCCount.value = String(cCnt);
      if (inpCSpd && document.activeElement !== inpCSpd) inpCSpd.value = cSpd.toFixed(2).replace(/\.?0+$/, '');
      if (inpCGap && document.activeElement !== inpCGap) inpCGap.value = cGap.toFixed(2).replace(/\.?0+$/, '');
      if (btnCLoop) btnCLoop.classList.toggle('active', Boolean(p.crowdLoop));
    }
  }

  const isPin = isWaypointPinPart(p, eff);
  const pinRow = document.getElementById('selPinRow');
  if (pinRow) {
    pinRow.classList.toggle('hidden', !isPin);
    if (isPin) {
      const inpPCode = document.getElementById('inpPinCode');
      const inpPRad = document.getElementById('inpPinRadius');
      const inpPDwell = document.getElementById('inpPinDwell');
      const pCode = String(p.pinCode || p.flowLabel || 'M1').trim();
      const pRad = Math.max(0.4, Math.min(15, Number(p.pinRadiusM ?? eff.traits?.waypoint_pin?.default_radius_m ?? 1.5) || 1.5));
      const pDwell = Math.max(0.2, Math.min(300, Number(p.pinDwellSec ?? eff.traits?.waypoint_pin?.default_dwell_s ?? 2.5) || 2.5));
      if (inpPCode && document.activeElement !== inpPCode) inpPCode.value = pCode;
      if (inpPRad && document.activeElement !== inpPRad) inpPRad.value = pRad.toFixed(2).replace(/\.?0+$/, '');
      if (inpPDwell && document.activeElement !== inpPDwell) inpPDwell.value = pDwell.toFixed(1).replace(/\.0$/, '');
    }
  }

  const isTestEq = isTestEquipmentPart(p);
  const testRow = document.getElementById('selTestRow');
  testRow.classList.toggle('hidden', !isTestEq);
  if (isTestEq) {
    const selMode = document.getElementById('selMachineMode');
    const inpT = document.getElementById('inpTestCode');
    const inpH = document.getElementById('inpTestHandling');
    const inpTT = document.getElementById('inpTestTime');
    const inpTEff = document.getElementById('inpTestEff');
    const inpTFail = document.getElementById('inpTestFail');
    const lblT = document.getElementById('lblTestPair');
    const isFlexMch = isFlexibleMachinePart(p, eff);
    const tCode = String(p.testCode || p.stationCode || '').trim();
    const tKey = normalizeLabelKey(tCode);
    const hSec = Number(p.handlingTimeSec ?? eff.traits?.test_handling_s ?? 1.2);
    const tSec = Number(p.testTimeSec ?? p.cycleTimeSec ?? eff.traits?.test_time_s ?? eff.traits?.processor?.cycle_time_s ?? 4.5);
    const tEff = Number(p.efficiencyPct ?? 100);
    const tFail = Number(p.failRatePct ?? 0);
    if (selMode) {
      selMode.classList.toggle('hidden', !isFlexMch);
      if (document.activeElement !== selMode) selMode.value = p.machineMode || 'auto';
    }
    if (document.activeElement !== inpT) inpT.value = tCode;
    if (document.activeElement !== inpH) inpH.value = hSec.toFixed(1).replace(/\.0$/, '');
    if (document.activeElement !== inpTT) inpTT.value = tSec.toFixed(1).replace(/\.0$/, '');
    if (inpTEff && document.activeElement !== inpTEff) inpTEff.value = String(Math.round(tEff));
    if (inpTFail && document.activeElement !== inpTFail) inpTFail.value = String(Math.round(tFail * 10) / 10);

    const simNode = simEngine.nodes.get(p.id);
    const effMode = isFlexMch
      ? (p._effectiveMachineMode || (simEngine.testStations.has(p.id) ? 'offline' : (simNode && (simNode.incomingCount > 0 || simNode.nextPartId) ? 'inline' : 'offline')))
      : 'offline';

    if (effMode === 'inline') {
      if (simNode?.isSemiAuto) {
        const hasOp = Boolean(p.linkedOpId && (store.factory.parts || []).some(x => x.id === p.linkedOpId));
        lblT.textContent = hasOp ? '⚡ Inline · Bán tự động ✓' : '⚡ Inline · Chờ gán OP';
      } else {
        lblT.textContent = tCode ? `⚡ Inline · Tự động (${tCode})` : '⚡ Inline · Tự động';
      }
      lblT.classList.add('test');
    } else {
      const matchedOp = (store.factory.parts || []).find(
        x => isOperatorPart(x) &&
          (x.levelId || 'lv-1') === (p.levelId || 'lv-1') &&
          (x.opRole === 'test' || x.opRole === 'station') &&
          (
            (p.linkedOpId && p.linkedOpId === x.id) ||
            (tKey && splitLabelList(x.stationCode).some(lbl => normalizeLabelKey(lbl) === tKey))
          )
      );
      if (matchedOp) {
        lblT.textContent = `✓ Offline · Khớp ${tCode || matchedOp.stationCode || matchedOp.name}`;
        lblT.classList.add('test');
      } else if (tKey) {
        lblT.textContent = `⚠ Offline · Chờ OP "${tCode}"`;
        lblT.classList.add('test');
      } else {
        lblT.textContent = isFlexMch ? 'Offline · Chưa gán mã' : t('unassigned');
        lblT.classList.remove('test');
      }
    }
  }

  const canRoofName = isRoofNameEligiblePart(p);
  const roofRow = document.getElementById('selRoofLabelRow');
  if (roofRow) {
    roofRow.classList.toggle('hidden', !canRoofName);
    if (canRoofName) {
      const inpRoof = document.getElementById('inpRoofLabel');
      const inpRoofRot = document.getElementById('inpRoofLabelRot');
      const btnClrRoof = document.getElementById('btnClearRoofLabel');
      const curRoof = String(p.roofLabel || '');
      const curRot = (((Number(p.roofLabelRot) || 0) % 360) + 360) % 360;
      if (inpRoof && document.activeElement !== inpRoof) inpRoof.value = curRoof;
      if (inpRoofRot && document.activeElement !== inpRoofRot) inpRoofRot.value = String(Math.round(curRot));
      if (btnClrRoof) btnClrRoof.classList.toggle('hidden', !curRoof.trim());
    }
  }

  const zNote = p.z ? ` · +${fmtM(p.z)}m` : '';
  const dispH = chuteSpan ? chuteSpan.totalSpanMm : p.h;
  document.getElementById('selTitle').innerHTML =
    `<b>${_escRes(p.name)}</b> · ${fmtM(p.l)}×${fmtM(p.w)}×${fmtM(dispH)} m${zNote}`;
  selToolbar.classList.remove('hidden');
  positionSelToolbarNearAnchor(sx, sy);
}

function rotateSelected() {
  const sel = store.getSelectedParts().filter(p => p.lineId !== 'line-struct');
  if (!sel.length) return;
  if (sel.length === 1) {
    const p = sel[0];
    const desc = store.getStackedDescendants(p);
    const exIds = new Set([p.id, ...desc.map(d => d.id)]);
    const cand = { ...p, rotDeg: ((p.rotDeg || 0) + 90) % 360 };
    const blocker = findBlocker(cand, exIds, p.supportPartId || null);
    if (blocker) { toast(`Xoay bị vướng "${blocker.name}"`, true); return; }
    store.snapshot();
    p.rotDeg = cand.rotDeg;
    for (const d of desc) {
      const dx = d.x - p.x;
      const dy = d.y - p.y;
      d.x = Math.round(p.x - dy);
      d.y = Math.round(p.y + dx);
      d.rotDeg = ((d.rotDeg || 0) + 90) % 360;
    }
    if (isOperatorPart(p)) {
      toast(`↻ Đã xoay hướng mặt ${p.name} sang ${p.rotDeg}° (ưu tiên làm việc theo hướng mặt)`);
    }
    store.emit('geometry');
    return;
  }
  store.snapshot();
  const cx = sel.reduce((s, x) => s + x.x, 0) / sel.length;
  const cy = sel.reduce((s, x) => s + x.y, 0) / sel.length;
  for (const p of sel) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    p.x = Math.round(cx - dy);
    p.y = Math.round(cy + dx);
    p.rotDeg = ((p.rotDeg || 0) + 90) % 360;
  }
  store.emit('geometry');
  toast(`Đã xoay cụm ${sel.length} đối tượng +90°`);
}

function alignSelected(mode) {
  const sel = store.getSelectedParts().filter(p => p.lineId !== 'line-struct');
  if (sel.length < 2) return;
  store.snapshot();
  if (mode === 'left') {
    const minX = Math.min(...sel.map(p => p.x));
    sel.forEach(p => { p.x = minX; });
    toast('Đã căn thẳng mép trái (X)');
  } else if (mode === 'centerX') {
    const avgX = Math.round(sel.reduce((s, p) => s + p.x, 0) / sel.length / 50) * 50;
    sel.forEach(p => { p.x = avgX; });
    toast('Đã căn giữa theo trục X');
  } else if (mode === 'alignY') {
    const avgY = Math.round(sel.reduce((s, p) => s + p.y, 0) / sel.length / 50) * 50;
    sel.forEach(p => { p.y = avgY; });
    toast('Đã căn thẳng hàng ngang (Y)');
  } else if (mode === 'distributeX' && sel.length >= 3) {
    const sorted = [...sel].sort((a, b) => a.x - b.x);
    const minX = sorted[0].x;
    const maxX = sorted[sorted.length - 1].x;
    const step = (maxX - minX) / (sorted.length - 1);
    sorted.forEach((p, idx) => { p.x = Math.round(minX + step * idx); });
    toast('Đã chia đều khoảng cách theo X');
  }
  store.emit('geometry');
}

function copySelected() {
  const sel = store.getSelectedParts().filter(p => p.lineId !== 'line-struct');
  if (!sel.length) return;
  if (sel.length > 1) {
    store.duplicateSelected(0, 1800);
    const copies = store.getSelectedParts();
    if (copies.length) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const cp of copies) {
        const halfL = (cp.l || 800) * 0.5, halfW = (cp.w || 800) * 0.5;
        const rMax = Math.max(halfL, halfW);
        minX = Math.min(minX, cp.x - rMax); maxX = Math.max(maxX, cp.x + rMax);
        minY = Math.min(minY, cp.y - rMax); maxY = Math.max(maxY, cp.y + rMax);
      }
      const visElev = store.getLevelElevationMm(copies[0].levelId || store.activeLevelId);
      showRectCadDimensions(minX, minY, Math.max(200, maxX - minX), Math.max(200, maxY - minY), visElev, 0x10b981, 'copy');
      if (_cadDimAutoClearTimer) clearTimeout(_cadDimAutoClearTimer);
      _cadDimAutoClearTimer = setTimeout(() => clearCadDimensions(), 2800);
    }
    toast(t('toast_duplicated_n', { n: sel.length }));
    return;
  }
  const p = sel[0];

  // Nhân bản OP thông minh: ưu tiên xuôi dòng băng tải trống kế bên + đánh mã nối tiếp +1 (không quay lại A1!)
  if (isOperatorPart(p)) {
    const pose = computeSmartDuplicateOpPose(p, store.factory.parts || []);
    if (pose) {
      const code = nextSequentialOpCode(p, store.factory.parts || [], store.factory.floorMarkings || [], {
        x: pose.x,
        y: pose.y,
        levelId: p.levelId || store.activeLevelId
      });
      store.duplicateSelected(pose.x - p.x, pose.y - p.y);
      const copy = store.getSelectedParts()[0];
      if (copy) {
        store.updatePart(copy.id, {
          rotDeg: pose.rotDeg,
          stationCode: code,
          name: `OP ${code}`,
          seatPartId: null,
          seated: copy.assetId === 'OPR_OPERATOR_SEATED_01'
        }, false);
        flashCopyCadDimensions(p, copy);
      }
      const dirLabel = pose.direction === 'downstream'
        ? 'xuôi dòng băng tải'
        : pose.direction === 'upstream'
          ? 'dọc băng tải'
          : 'bên cạnh';
      toast(`👥 Đã nhân bản ${code} (${dirLabel})`);
      return;
    }
  }

  const r = degToRad(p.rotDeg || 0);
  const along = { x: Math.cos(r), y: Math.sin(r) };
  const across = { x: -Math.sin(r), y: Math.cos(r) };
  const tries = [
    { d: along, k: p.l + 250 }, { d: across, k: p.w + 250 },
    { d: { x: -along.x, y: -along.y }, k: p.l + 250 }, { d: { x: -across.x, y: -across.y }, k: p.w + 250 }
  ];
  for (const tTry of tries) {
    const cand = { ...p, x: Math.round(p.x + tTry.d.x * tTry.k), y: Math.round(p.y + tTry.d.y * tTry.k) };
    if (!findBlocker(cand)) {
      store.duplicateSelected(cand.x - p.x, cand.y - p.y);
      const copy = store.getSelectedParts()[0];
      if (copy) flashCopyCadDimensions(p, copy);
      toast(`${t('dim_copied')} (${fmtM(p.l)} × ${fmtM(p.w)} × ${fmtM(p.h)} m)`);
      return;
    }
  }
  // Nếu xung quanh chật kín mà vật cho phép xếp chồng -> tự chồng lên trên luôn!
  if (p.stackable) {
    store.stackOneOnSelected();
    toast('Xung quanh kín chỗ — đã xếp chồng thêm 1 lớp lên đỉnh!');
    return;
  }
  toast('Xung quanh hết chỗ trống để nhân bản', true);
}

/**
 * Kéo dài đoạn thân giữa của băng tải theo chiều dài mới (newLenMm),
 * ưu tiên neo cố định đầu đuôi (-X) để băng tải vươn thẳng về phía trước mà không đâm ngược vào máy sau!
 */
function stretchPartLengthMm(part, newLenMm) {
  const clampedL = Math.max(450, Math.min(50000, Math.round(newLenMm)));
  const deltaHalf = (clampedL - part.l) * 0.5;
  const rad = degToRad(part.rotDeg || 0);
  const tailAnchoredX = Math.round(part.x + Math.cos(rad) * deltaHalf);
  const tailAnchoredY = Math.round(part.y + Math.sin(rad) * deltaHalf);
  const slopePatch = part.hEnd != null
    ? (() => {
        const ns = getConveyorSlopeMetrics({ ...part, l: clampedL });
        return { hEnd: ns.isSloped ? ns.hEndMm : null };
      })()
    : {};

  const candTail = { ...part, l: clampedL, x: tailAnchoredX, y: tailAnchoredY, ...slopePatch };
  if (!findBlocker(candTail, new Set([part.id]))) {
    store.updatePart(part.id, { l: clampedL, x: tailAnchoredX, y: tailAnchoredY, ...slopePatch }, true);
    toast(`Đã kéo dài đoạn giữa thành ${fmtM(clampedL)} m (2 đầu động cơ giữ nguyên tỷ lệ)`);
    return;
  }

  // Nếu phía trước vướng máy -> thử giãn đều từ tâm
  const candCenter = { ...part, l: clampedL, ...slopePatch };
  if (!findBlocker(candCenter, new Set([part.id]))) {
    store.updatePart(part.id, { l: clampedL, ...slopePatch }, true);
    toast(`Đã đổi chiều dài thành ${fmtM(clampedL)} m`);
    return;
  }
  toast('Không kéo dài được: phía trước đang vướng thiết bị khác!', true);
}

/**
 * Điều chỉnh chiều cao chân băng tải linh hoạt (200 mm .. 1800 mm) phẳng đều 2 đầu cho toàn bộ 12 loại CNV_*.
 */
function setConveyorHeightMm(part, nextHMm) {
  if (!part) return;
  if (part.deckPos === 'upper' || part.deckPos === 'lower' || Boolean(part.upperDeck)) return;
  const clampedH = Math.max(200, Math.min(1800, Math.round(Number(nextHMm) || 800)));
  if (Math.round(Number(part.h) || 800) === clampedH && part.hEnd == null) return;
  store.updatePart(part.id, { h: clampedH, hEnd: null }, true);
  if (workspaceMode === 'sim' || simEngine.simTime > 0) {
    simEngine.rebuildNetwork();
  }
  updateSelToolbar();
  if (!accPanel.classList.contains('hidden')) {
    const fresh = store.getPart(part.id);
    if (fresh) renderAccPanel(fresh);
  }
  toast(t('conv_height_toast', { m: fmtM(clampedH) }));
}

/**
 * Điều chỉnh riêng chiều cao đầu vào H1 (-X) và đầu ra H2 (+X) cho băng tải nghiêng (tối đa ~28°).
 */
function setConveyorSlopeHeightsMm(part, nextH1Mm, nextH2Mm) {
  if (!part || !supportsSlopedConveyorPart(part)) return;
  const h1 = Math.max(200, Math.min(1800, Math.round(Number(nextH1Mm) || 800)));
  const h2Raw = Math.max(200, Math.min(1800, Math.round(Number(nextH2Mm) || h1)));
  const metrics = getConveyorSlopeMetrics({ ...part, h: h1, hEnd: h2Raw });
  const finalH1 = metrics.hStartMm;
  const finalH2 = metrics.hEndMm;
  const isSloped = Math.abs(finalH2 - finalH1) >= 5;
  store.updatePart(part.id, { h: finalH1, hEnd: isSloped ? finalH2 : null }, true);
  if (workspaceMode === 'sim' || simEngine.simTime > 0) {
    simEngine.rebuildNetwork();
  }
  updateSelToolbar();
  if (!accPanel.classList.contains('hidden')) {
    const fresh = store.getPart(part.id);
    if (fresh) renderAccPanel(fresh);
  }
  if (isSloped) {
    const degStr = `${metrics.slopeDeg >= 0 ? '+' : ''}${Math.round(metrics.slopeDeg)}`;
    toast(t('conv_slope_toast', { h1: fmtM(finalH1), h2: fmtM(finalH2), deg: degStr }));
  } else {
    toast(t('conv_height_toast', { m: fmtM(finalH1) }));
  }
}

function toggleConveyorSlope(part) {
  if (!part || !supportsSlopedConveyorPart(part)) return;
  const cur = getConveyorSlopeMetrics(part);
  if (cur.isSloped) {
    setConveyorHeightMm(part, cur.hStartMm);
    return;
  }
  const stepMm = Math.max(50, Math.min(cur.maxDeltaMm, 300));
  const nextH2 = (cur.hStartMm + stepMm <= 1800)
    ? (cur.hStartMm + stepMm)
    : Math.max(200, cur.hStartMm - stepMm);
  setConveyorSlopeHeightsMm(part, cur.hStartMm, nextH2);
}

function swapConveyorSlope(part) {
  if (!part || !supportsSlopedConveyorPart(part)) return;
  const cur = getConveyorSlopeMetrics(part);
  if (!cur.isSloped) return;
  setConveyorSlopeHeightsMm(part, cur.hEndMm, cur.hStartMm);
}

/**
 * Đồng bộ chiều cao chân (H) của băng tải hiện tại sang toàn bộ các băng tải nối liền cùng chuỗi trên cùng tầng.
 */
function syncConnectedConveyorChainHeight(rootPart) {
  if (!rootPart) return;
  if (rootPart.deckPos === 'upper' || rootPart.deckPos === 'lower' || Boolean(rootPart.upperDeck)) return;
  const targetH = Math.max(200, Math.min(1800, Math.round(Number(rootPart.h) || 800)));
  const lvId = rootPart.levelId || 'lv-1';
  const rootDeck = rootPart.deckPos || (rootPart.upperDeck ? 'upper' : 'floor');
  const candidates = (store.factory.parts || []).filter(p => {
    if (!p || (p.levelId || 'lv-1') !== lvId) return false;
    if (!isAnyConveyorPart(p)) return false;
    const aid = String(p.assetId || '');
    if (!aid.startsWith('CNV_') && p.shape !== 'conveyor' && !p.moduleId?.includes('conveyor')) return false;
    const deck = p.deckPos || (p.upperDeck ? 'upper' : 'floor');
    return deck === rootDeck;
  });

  const portsById = new Map();
  for (const cp of candidates) {
    const ports = getPartWorldPorts(cp) || [];
    portsById.set(cp.id, ports);
  }

  const visited = new Set([rootPart.id]);
  const queue = [rootPart];
  const chain = [rootPart];
  const PORT_TOL_MM = 260;

  while (queue.length) {
    const cur = queue.shift();
    const curPorts = portsById.get(cur.id) || [];
    if (!curPorts.length) continue;
    for (const cand of candidates) {
      if (visited.has(cand.id)) continue;
      const candPorts = portsById.get(cand.id) || [];
      let linked = false;
      for (const pA of curPorts) {
        for (const pB of candPorts) {
          if (Math.hypot((pA.x || 0) - (pB.x || 0), (pA.y || 0) - (pB.y || 0)) <= PORT_TOL_MM) {
            linked = true;
            break;
          }
        }
        if (linked) break;
      }
      if (linked) {
        visited.add(cand.id);
        queue.push(cand);
        chain.push(cand);
      }
    }
  }

  store.snapshot();
  for (const cp of chain) {
    store.updatePart(cp.id, { h: targetH, hEnd: null }, false);
  }
  store.emit('geometry');
  if (workspaceMode === 'sim' || simEngine.simTime > 0) {
    simEngine.rebuildNetwork();
  }
  updateSelToolbar();
  if (!accPanel.classList.contains('hidden')) {
    const fresh = store.getPart(rootPart.id);
    if (fresh) renderAccPanel(fresh);
  }
  toast(t('conv_sync_chain_toast', { m: fmtM(targetH), n: chain.length }));
}

async function resizeSelected() {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const ans = await popups.prompt({
    title: t('prompt_resize_title'),
    hint: t('prompt_resize_hint'),
    defaultValue: `${fmtM(p.l)} x ${fmtM(p.w)} x ${fmtM(p.h)}`,
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: selToolbar
  });
  if (!ans) return;
  const livePart = store.getPart(p.id);
  if (!livePart) return;
  const nums = ans.replace(/,/g, '.').split(/[x×*\s]+/).map(Number).filter(n => n > 0);
  if (!nums.length) return;
  const toMm = (v) => (v >= 150 ? Math.round(v) : Math.round(v * 1000));

  if (nums.length === 1) {
    stretchPartLengthMm(livePart, toMm(nums[0]));
    return;
  }
  const patch = { l: Math.max(300, toMm(nums[0])), w: Math.max(200, toMm(nums[1])) };
  if (nums[2]) patch.h = Math.max(200, toMm(nums[2]));
  store.updatePart(livePart.id, patch, true);
}

async function changeElevationSelected() {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const ans = await popups.prompt({
    title: t('prompt_base_elev_title'),
    defaultValue: fmtM(p.z || 0),
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: selToolbar
  });
  if (ans === null) return;
  const livePart = store.getPart(p.id);
  if (!livePart) return;
  const valM = parseFloat(ans.replace(',', '.'));
  if (!Number.isNaN(valM)) {
    store.updatePart(livePart.id, { z: Math.max(0, Math.round(valM * 1000)) }, true);
  }
}

async function renameSelected() {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const name = await popups.prompt({
    title: t('prompt_rename_part_title'),
    defaultValue: p.name,
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: selToolbar
  });
  if (name && name.trim()) {
    const livePart = store.getPart(p.id);
    if (livePart) store.updatePart(livePart.id, { name: name.trim() }, true);
  }
}

function deleteSelected() {
  if (store.selectedMarkingId) {
    store.deleteFloorMarking(store.selectedMarkingId);
    syncBuildBarVisibility();
    toast('Đã xóa ô vạch kẻ sàn 5S');
    return;
  }
  if (store.selectedPathId) {
    const pt = (store.factory.paths || []).find(p => p.id === store.selectedPathId);
    const isWall = pt?.kind === 'wall';
    store.deletePathById(store.selectedPathId);
    syncBuildBarVisibility();
    toast(isWall ? 'Đã xóa tường' : 'Đã xóa lối đi vạch vàng 5S');
    return;
  }
  if (store.selectedSlabId) {
    store.deleteSlab(store.selectedSlabId);
    syncBuildBarToSlab(null);
    toast('Đã xóa tấm sàn');
    return;
  }
  const n = store.deleteSelected();
  if (n) toast(`Đã xóa ${n} đối tượng (Ctrl+Z để lấy lại)`);
}

function cycleSelectedPartTier(targetPart = null) {
  const p = targetPart || (store.getSelectedParts().length === 1 ? store.getSelectedParts()[0] : null);
  if (!p) return false;
  const info = getMultiTierHostInfo(p);
  if (!info || info.tiers.length < 2) return false;

  const { host, tiers, currentTierIndex } = info;
  const descendants = store.getStackedDescendants(p);
  const excludeSet = new Set([p.id, ...descendants.map(d => d.id)]);
  const totalStackH = descendants.reduce((maxH, d) => Math.max(maxH, ((d.z || 0) - (p.z || 0)) + d.h), p.h);

  for (let step = 1; step <= tiers.length; step++) {
    const nextIdx = (currentTierIndex + step) % tiers.length;
    if (nextIdx === currentTierIndex) break;
    const nextTier = tiers[nextIdx];
    if (totalStackH > (nextTier.maxItemH || 950)) continue;

    const dz = nextTier.topZ - (p.z || 0);
    const cand = { ...p, z: nextTier.topZ, supportPartId: host.id };
    if (findBlocker(cand, excludeSet, host.id)) continue;

    let childBlocked = false;
    for (const d of descendants) {
      if (findBlocker({ ...d, z: (d.z || 0) + dz }, excludeSet, p.id)) {
        childBlocked = true;
        break;
      }
    }
    if (childBlocked) continue;

    store.snapshot();
    p.z = nextTier.topZ;
    p.supportPartId = host.id;
    for (const d of descendants) {
      d.z = (d.z || 0) + dz;
    }
    store.emit('geometry');
    updateSelToolbar();
    if (!accPanel.classList.contains('hidden')) renderAccPanel(p);
    toast(`⇅ Đã chuyển "${p.name}" sang ${nextTier.tierLabel} (+${fmtM(nextTier.topZ)}m)`);
    return true;
  }

  toast('Các tầng còn lại đã kín chỗ tại vị trí này hoặc không đủ chiều cao khoang!', true);
  return false;
}

selToolbar.addEventListener('click', (e) => {
  const pitchBtn = e.target.closest('[data-pitch-delta]');
  if (pitchBtn) {
    const sel = store.getSelectedParts();
    if (sel.length === 1) {
      const p = sel[0];
      const curSpec = getConveyorPitchSpec(p, getEffectiveContract(p).traits);
      const nextSec = Math.max(0.2, Math.min(120, Math.round((curSpec.pitchSec + Number(pitchBtn.dataset.pitchDelta)) * 10) / 10));
      const nextSpd = (curSpec.pitchM) / nextSec;
      store.updatePart(p.id, { pitchSec: nextSec, pitchCm: curSpec.pitchCm, speedM_s: nextSpd }, true);
      updateSelToolbar();
      toast(`⏱ Nhịp băng tải: ${nextSec.toFixed(1).replace(/\.0$/, '')} s/ô (${curSpec.pitchCm}cm · ${nextSpd.toFixed(2)} m/s)`);
    }
    return;
  }
  const stretchBtn = e.target.closest('[data-stretch]');
  if (stretchBtn) {
    const sel = store.getSelectedParts();
    if (sel.length === 1) {
      stretchPartLengthMm(sel[0], sel[0].l + Number(stretchBtn.dataset.stretch));
    }
    return;
  }
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'stack') {
    const created = store.stackOneOnSelected();
    if (created) toast(`Đã chồng lên cao độ +${fmtM(created.z)}m`);
  } else if (act === 'cycle_tier') {
    cycleSelectedPartTier();
  } else if (act === 'accessories') {
    const sel = store.getSelectedParts();
    const p0 = sel[0];
    const hasGlueAcc = Boolean(
      p0 && (
        isSemiAutoGlueDispenserPart(p0) ||
        p0.traits?.supports_glue_tank_acc ||
        p0.contract?.traits?.supports_glue_tank_acc
      )
    );
    const hasSmtFeederAcc = Boolean(
      p0 && (
        p0.assetId === 'MCH_PICK_PLACE_01' ||
        p0.traits?.supports_smt_feeder_acc ||
        p0.contract?.traits?.supports_smt_feeder_acc ||
        getEffectiveContract(p0)?.traits?.supports_smt_feeder_acc
      )
    );
    if (sel.length === 1 && (isConfigurableConveyor(p0) || isOperatorPart(p0) || hasGlueAcc || hasSmtFeederAcc || isTrashChutePart(p0))) {
      if (accPanel.classList.contains('hidden')) openAccPanelAt(p0);
      else accPanel.classList.add('hidden');
    }
  } else if (act === 'stopper') {
    const sel = store.getSelectedParts();
    if (sel.length === 1) {
      simEngine.toggleStopper(sel[0].id);
      updateSelToolbar();
      toast(simEngine.stopperStates.get(sel[0].id) ? '🛑 Đã BẬT chốt chặn Stopper' : '🟢 Đã MỞ chốt chặn Stopper');
    }
  } else if (act === 'lifter_mode') {
    const sel = store.getSelectedParts();
    if (sel.length === 1) {
      const cur = sel[0].lifterMode || 'down';
      const next = cur === 'up' ? 'down' : 'up';
      store.updatePart(sel[0].id, { lifterMode: next }, true);
      if (workspaceMode === 'sim') simEngine.rebuildNetwork();
      updateSelToolbar();
      toast(next === 'up' ? '⇅ Đã chuyển Lifter sang chiều NÂNG (0.25m → 0.80m)' : '⇅ Đã chuyển Lifter sang chiều HẠ (0.80m → 0.25m)');
    }
  } else if (act === 'veh_route') {
    const sel = store.getSelectedParts();
    if (sel.length === 1 && isVehiclePart(sel[0])) startVehRouteDraft(sel[0]);
  } else if (act === 'veh_route_clear') {
    const sel = store.getSelectedParts();
    if (sel.length === 1 && isVehiclePart(sel[0])) {
      store.updatePart(sel[0].id, { waypoints: [], routeLoop: false, vehMode: 'auto_flow' }, true);
      if (workspaceMode === 'sim') simEngine.rebuildNetwork();
      updateSelToolbar();
      toast(t('route_deleted_toast'));
    }
  } else if (act === 'rotate') rotateSelected();
  else if (act === 'copy') copySelected();
  else if (act === 'size') resizeSelected();
  else if (act === 'elev') changeElevationSelected();
  else if (act === 'rename') renameSelected();
  else if (act === 'delete') deleteSelected();
});

function syncSelExpandBtnText() {
  const btn = document.getElementById('btnSelExpand');
  if (!btn) return;
  const expanded = selToolbar.classList.contains('expanded');
  btn.classList.toggle('active', expanded);
  btn.innerHTML = expanded
    ? `${iconSvg('chevronUp', 'ico sm')} <span>${_escRes(t('collapse'))}</span>`
    : `${iconSvg('sliders', 'ico sm')} <span>${_escRes(t('details'))}</span>`;
}
document.getElementById('btnSelExpand').addEventListener('click', () => {
  selToolbar.classList.toggle('expanded');
  syncSelExpandBtnText();
});

document.getElementById('btnAlignLeft').addEventListener('click', () => alignSelected('left'));
document.getElementById('btnAlignCenter').addEventListener('click', () => alignSelected('centerX'));
document.getElementById('btnAlignY').addEventListener('click', () => alignSelected('alignY'));
document.getElementById('btnDistributeX').addEventListener('click', () => alignSelected('distributeX'));
document.getElementById('btnMultiRotate').addEventListener('click', () => rotateSelected());
document.getElementById('btnMultiCopy').addEventListener('click', () => copySelected());
document.getElementById('btnMultiDelete').addEventListener('click', () => deleteSelected());

function matchSelectedConveyorToUpperChain(targetPart = null) {
  const p = targetPart || (store.getSelectedParts().length === 1 ? store.getSelectedParts()[0] : null);
  if (!p || !isStraightConveyorPart(p)) return false;
  const span = computeUpperChainSpan(p, store.factory.parts || []);
  if (!span) {
    toast('Không tìm thấy chuỗi băng tải / lò hàn thẳng hàng gần đối tượng này', true);
    return false;
  }
  store.updatePart(p.id, { x: span.x, y: span.y, l: span.l, rotDeg: span.rotDeg }, true);
  if (workspaceMode === 'sim') {
    simEngine.rebuildNetwork();
    updateSimBarUI(simEngine.getMetrics());
  }
  toast(`📏 Đã tự khớp chiều dài ${fmtM(span.l)}m (${span.partCount} thiết bị trên tuyến — không cần cộng tay!)`);
  return true;
}

function setConveyorDeckPos(targetPart, nextDeckPos = 'upper') {
  if (!targetPart || !isStraightConveyorPart(targetPart)) return null;
  const host = targetPart.supportPartId
    ? (store.factory.parts || []).find(x => x.id === targetPart.supportPartId)
    : null;
  const baseTopZ = host ? ((host.z || 0) + (host.h || 800)) : 800;
  if (nextDeckPos === 'floor') {
    store.updatePart(targetPart.id, { deckPos: 'floor', upperDeck: false, z: 0, h: 800, hEnd: null, supportPartId: null }, true);
    toast(`⬇ Đã đưa "${targetPart.name}" về cao độ sàn (0.80m)`);
  } else if (nextDeckPos === 'lower') {
    const zLow = Math.max(250, baseTopZ - 220);
    store.updatePart(targetPart.id, { deckPos: 'lower', upperDeck: false, z: zLow, h: 110, hEnd: null }, true);
    toast(`⬇ Đã đặt "${targetPart.name}" ở DƯỚI (-11cm · mặt băng ${fmtM(zLow + 110)}m)`);
  } else {
    const zUp = baseTopZ;
    store.updatePart(targetPart.id, { deckPos: 'upper', upperDeck: true, z: zUp, h: 110, hEnd: null }, true);
    toast(`⬆ Đã đặt "${targetPart.name}" ở TRÊN (+11cm · mặt băng ${fmtM(zUp + 110)}m)`);
  }
  if (workspaceMode === 'sim') {
    simEngine.rebuildNetwork();
    updateSimBarUI(simEngine.getMetrics());
  }
  return (store.factory.parts || []).find(x => x.id === targetPart.id) || targetPart;
}

function spawnOrToggleUpperDeckConveyor(targetPart = null, preferredDeck = null) {
  const p = targetPart || (store.getSelectedParts().length === 1 ? store.getSelectedParts()[0] : null);
  if (!p || !isStraightConveyorPart(p)) return null;
  const curDeck = p.deckPos || (p.upperDeck ? 'upper' : 'floor');
  if (preferredDeck) {
    return setConveyorDeckPos(p, preferredDeck);
  }
  if (curDeck === 'upper') {
    return setConveyorDeckPos(p, 'lower');
  }
  if (curDeck === 'lower') {
    return setConveyorDeckPos(p, 'floor');
  }
  const catalog = store.getAllCatalog();
  const baseTpl = catalog.find(t => t.assetId === 'CNV_BELT_1M_01') || catalog.find(t => t.moduleId === 'belt_conveyor_1m') || p;
  const mainTopZ = (p.z || 0) + (p.h || 800);
  const useL = p.l || 1000;
  const created = store.addPart(baseTpl, {
    name: `Băng tải phụ Trên/Dưới (${fmtM(useL)}m)`,
    x: p.x,
    y: p.y,
    z: mainTopZ,
    l: useL,
    w: Math.min(p.w || 600, 480),
    h: 110,
    rotDeg: p.rotDeg || 0,
    deckPos: 'upper',
    upperDeck: true,
    supportPartId: p.id,
    levelId: p.levelId || store.activeLevelId,
    zoneId: p.zoneId || store.activeZoneId,
    lineId: p.lineId || lineForZone(p.zoneId || store.activeZoneId)
  });
  if (created) {
    store.selectedIds = new Set([created.id]);
    store.emit('selection');
    toast(`⬆ Đã tạo Băng phụ TRÊN (+11cm · ${fmtM(mainTopZ + 110)}m) · Bấm đổi Dưới (-11cm) hoặc R xoay ngang 90°`);
  }
  return created;
}

function spawnConveyorMatchingSelection(kind = 'under_return') {
  const sel = store.getSelectedParts();
  const span = computeSelectionSpan(sel);
  if (!span) {
    toast('Hãy chọn ít nhất 2 băng tải / lò hàn / máy thẳng hàng để khớp tổng chiều dài', true);
    return null;
  }
  const catalog = store.getAllCatalog();
  if (kind === 'upper_deck' || kind === 'lower_deck') {
    const isLower = kind === 'lower_deck';
    const baseTpl = catalog.find(t => t.assetId === 'CNV_BELT_1M_01') || catalog.find(t => t.moduleId === 'belt_conveyor_1m');
    if (!baseTpl) return null;
    const zPos = isLower ? 580 : 800;
    const created = store.addPart(baseTpl, {
      name: `Băng phụ ${isLower ? 'Dưới -11cm' : 'Trên +11cm'} (${fmtM(span.l)}m)`,
      x: span.x,
      y: span.y,
      z: zPos,
      l: span.l,
      w: Math.min(span.w || 600, 480),
      h: 110,
      rotDeg: span.rotDeg,
      deckPos: isLower ? 'lower' : 'upper',
      upperDeck: !isLower,
      levelId: span.levelId || store.activeLevelId,
      zoneId: span.zoneId || store.activeZoneId,
      lineId: span.lineId || lineForZone(span.zoneId || store.activeZoneId)
    });
    if (created) {
      store.selectedIds = new Set([created.id]);
      store.emit('selection');
      toast(`${isLower ? '⬇' : '⬆'} Đã tạo Băng phụ ${isLower ? 'Dưới (-11cm)' : 'Trên (+11cm)'} khớp chuẩn ${fmtM(span.l)}m (${span.count} cụm)`);
    }
    return created;
  }
  // Mặc định: Băng tải hồi Jig dưới gầm (CNV_JIG_RETURN_01)
  const retTpl = catalog.find(t => t.assetId === 'CNV_JIG_RETURN_01') || catalog.find(t => t.moduleId === 'belt_conveyor_1m');
  if (!retTpl) return null;
  const created = store.addPart(retTpl, {
    name: `Băng hồi Jig gầm (${fmtM(span.l)}m)`,
    moduleId: 'belt_conveyor_1m',
    x: span.x,
    y: span.y,
    z: 0,
    l: span.l,
    w: 420,
    h: 250,
    rotDeg: (span.rotDeg + 180) % 360,
    levelId: span.levelId || store.activeLevelId,
    zoneId: span.zoneId || store.activeZoneId,
    lineId: span.lineId || lineForZone(span.zoneId || store.activeZoneId),
    accessories: { endSensor: { on: false } }
  });
  if (created) {
    store.selectedIds = new Set([created.id]);
    store.emit('selection');
    toast(`⚡ Đã tạo Băng hồi Jig gầm khớp đúng ${fmtM(span.l)}m (${span.count} thiết bị trên tuyến)`);
  }
  return created;
}

document.getElementById('btnMatchUpperChain')?.addEventListener('click', () => matchSelectedConveyorToUpperChain());
document.getElementById('btnSpawnUpperDeck')?.addEventListener('click', () => spawnOrToggleUpperDeckConveyor());
document.getElementById('btnMultiSpawnReturn')?.addEventListener('click', () => spawnConveyorMatchingSelection('under_return'));
document.getElementById('btnMultiSpawnUpper')?.addEventListener('click', () => spawnConveyorMatchingSelection('upper_deck'));
document.getElementById('btnMultiSpawnLower')?.addEventListener('click', () => spawnConveyorMatchingSelection('lower_deck'));

document.getElementById('selBatchConvField')?.addEventListener('change', () => {
  updateSelToolbar();
});

document.getElementById('btnApplyBatch').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length < 2) return;
  const kind = document.getElementById('multiBatchEdit').dataset.batchKind;
  const val = parseFloat(String(document.getElementById('inpBatchVal').value).replace(',', '.'));
  if (Number.isNaN(val) || val <= 0) {
    toast('Giá trị không hợp lệ', true);
    return;
  }
  store.snapshot();
  if (kind === 'op_ct') {
    const ct = Math.max(0.2, Math.min(120, Math.round(val * 10) / 10));
    for (const p of sel) store.updatePart(p.id, { cycleTimeSec: ct }, false);
    toast(`Đã đặt C.T = ${ct}s cho ${sel.length} OP`);
  } else if (kind === 'conv_height') {
    const hMm = Math.max(200, Math.min(1800, val >= 150 ? Math.round(val) : Math.round(val * 1000)));
    let updatedN = 0;
    for (const p of sel) {
      if (p.deckPos === 'upper' || p.deckPos === 'lower' || Boolean(p.upperDeck)) continue;
      store.updatePart(p.id, { h: hMm, hEnd: null }, false);
      updatedN++;
    }
    toast(t('conv_sync_chain_toast', { m: fmtM(hMm), n: updatedN }));
  } else if (kind === 'conv_pitch') {
    const sec = Math.max(0.2, Math.min(120, Math.round(val * 10) / 10));
    for (const p of sel) {
      const cur = getConveyorPitchSpec(p, getEffectiveContract(p).traits);
      store.updatePart(p.id, { pitchSec: sec, pitchCm: cur.pitchCm, speedM_s: cur.pitchM / sec }, false);
    }
    toast(`Đã đặt nhịp ${sec} s/ô cho ${sel.length} băng tải`);
  } else if (kind === 'cnt_cap') {
    const cap = Math.max(1, Math.min(9999, Math.round(val)));
    for (const p of sel) store.updatePart(p.id, { capacity: cap }, false);
    toast(`Đã đặt sức chứa ${cap} sp cho ${sel.length} dụng cụ`);
  }
  store.emit('geometry');
  updateSelToolbar();
});

// Kéo ngang trên nhãn (.scrub-lbl) để tăng/giảm thông số nhanh bằng cử chỉ
selToolbar.addEventListener('pointerdown', (e) => {
  const lbl = e.target.closest('.scrub-lbl[data-scrub-target]');
  if (!lbl || e.button !== 0) return;
  const targetId = lbl.dataset.scrubTarget;
  const inp = document.getElementById(targetId);
  if (!inp) return;
  e.preventDefault();

  const step = Number(lbl.dataset.scrubStep || inp.step || 0.1) || 0.1;
  const minVal = inp.min !== '' ? Number(inp.min) : 0.1;
  const maxVal = inp.max !== '' ? Number(inp.max) : 9999;
  const startVal = parseFloat(String(inp.value).replace(',', '.')) || minVal;
  const startX = e.clientX;
  let lastVal = startVal;

  lbl.setPointerCapture?.(e.pointerId);
  const onMove = (ev) => {
    const steps = Math.round((ev.clientX - startX) / 6);
    const raw = Math.max(minVal, Math.min(maxVal, startVal + steps * step));
    const rounded = step >= 1 ? Math.round(raw) : Math.round(raw * 100) / 100;
    if (rounded !== lastVal) {
      lastVal = rounded;
      inp.value = String(rounded);
    }
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (lastVal !== startVal) {
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
});

// ==================== QUẢN LÝ TẦNG & CHẾ ĐỘ TÁCH LỚP CHỌN TẦNG 3D TƯƠNG TÁC ====================
let editingLevelId = null;
let floorPickerClickStart = null;

function formatLevelShortTag(idx1Based) {
  const n = Math.max(1, Number(idx1Based) || 1);
  const lang = getLang();
  return lang === 'vi' ? `T${n}` : (lang === 'zh' ? `${n}F` : `L${n}`);
}

function clearCrossFloorSelection() {
  store.selectedIds.clear();
  store.selectedSlabId = null;
  store.selectedMarkingId = null;
  store.selectedPathId = null;
  hideSelToolbar();
}

function hideFloorStackCallout() {}
function updateFloorStackCallout() {}

function formatWorkshopDisplayName(ws, multiLevel = false) {
  if (!ws) return `${t('workshop_prefix')} 1`;
  const baseName = ws.customName || `${t('workshop_prefix')} ${ws.indexOnLevel}`;
  if (!multiLevel) return baseName;
  return `${formatLevelShortTag(ws.levelIndex)} · ${baseName}`;
}

function formatWorkshopBadgeTag(ws, multiLevel = false) {
  if (!ws) return t('workshop_short_tag', { n: 1 });
  const wTag = t('workshop_short_tag', { n: ws.indexOnLevel });
  return multiLevel ? `${formatLevelShortTag(ws.levelIndex)}·${wTag}` : wTag;
}

function syncLevelContextPill() {
  const btnLv = document.getElementById('btnLevelToggle');
  if (btnLv) {
    btnLv.classList.toggle('picker-open', Boolean(store.floorPickerOpen));
    let isGhost = false;
    if (store.spatialScopeMode === 'workshop') {
      const actWs = store.getActiveWorkshop();
      isGhost = Boolean(actWs && store.getUnexplodedWorkshopDisplayMode(actWs.id) === 'ghost');
    } else {
      const activeLv = store.getActiveLevel();
      isGhost = Boolean(activeLv && store.getUnexplodedLevelDisplayMode(activeLv.id) === 'ghost');
    }
    btnLv.classList.toggle('active-ghost', isGhost);
  }
}

let editingWorkshopId = null;
let _levelBarCloseTimer = null;
let _pickerLevelFlagsTouched = false;

function showLevelBarSmooth() {
  const el = document.getElementById('levelBar');
  if (!el) return;
  if (_levelBarCloseTimer) {
    clearTimeout(_levelBarCloseTimer);
    _levelBarCloseTimer = null;
  }
  el.classList.remove('hidden', 'is-closing');
  requestAnimationFrame(() => {
    el.classList.add('is-open');
  });
}

function hideLevelBarSmooth(immediate = false) {
  const el = document.getElementById('levelBar');
  if (!el) return;
  if (_levelBarCloseTimer) {
    clearTimeout(_levelBarCloseTimer);
    _levelBarCloseTimer = null;
  }
  el.classList.remove('is-open');
  if (immediate || el.classList.contains('hidden')) {
    el.classList.remove('is-closing');
    el.classList.add('hidden');
    return;
  }
  el.classList.add('is-closing');
  _levelBarCloseTimer = setTimeout(() => {
    _levelBarCloseTimer = null;
    if (!store.floorPickerOpen) {
      el.classList.remove('is-closing');
      el.classList.add('hidden');
    }
  }, 210);
}

function openFloorStackPicker3D() {
  if (workspaceMode === 'present') return;
  if (st.mode === 'placing' || st.mode === 'trayDrag' || st.mode === 'zoomWin') stopPlacing();
  if (buildTool) setBuildTool(null);
  closeTrayContext();
  accPanel.classList.add('hidden');

  store.floorPickerOpen = true;
  store._explodedLevels = false;
  _pickerLevelFlagsTouched = false;
  editingLevelId = null;
  editingWorkshopId = null;
  // store.emit('visibility') đã đồng bộ renderLevelsBar() + renderStats() + scene3d.onSpatialVisibilityChanged
  store.emit('visibility');
  showLevelBarSmooth();
  document.getElementById('btnLevelToggle')?.classList.add('active', 'picker-open');
  syncLevelContextPill();

  scene3d.flyToFloorStackOverview?.(560);
  hint(store.spatialScopeMode === 'workshop' ? t('ws_picker_hint') : t('lv_picker_hint'));
}

function closeFloorStackPicker3D(targetLevelId = null, nextViewMode = null, targetWorkshopId = null) {
  const isWsMode = store.spatialScopeMode === 'workshop';
  let chosenWs = null;
  if (isWsMode) {
    if (targetWorkshopId) {
      chosenWs = store.getWorkshopById(targetWorkshopId);
    } else if (targetLevelId) {
      const wsOnTargetLv = store.getWorkshops(targetLevelId);
      const actWs = store.getActiveWorkshop();
      chosenWs = (actWs && actWs.levelId === targetLevelId) ? actWs : (wsOnTargetLv[0] || null);
      if (!chosenWs) {
        store.activeWorkshopId = null;
      }
    } else {
      chosenWs = store.getActiveWorkshop();
    }
    if (chosenWs) {
      const prevWsId = store.activeWorkshopId;
      store.activeWorkshopId = chosenWs.id;
      if (targetWorkshopId) {
        // Khi chủ động chọn 1 xưởng cụ thể -> luôn tách/cô lập sạch vào xưởng đó (gỡ cờ ẩn/mờ tùy chỉnh cũ nếu còn)
        store.workshopCustomFlags = false;
        for (const s of store.factory.slabs || []) {
          if (!s) continue;
          s.wsVisible = true;
          s.wsGhost = false;
        }
      }
      if (chosenWs.id !== prevWsId) {
        store.selectedIds.clear();
        store.selectedSlabId = null;
        store.selectedMarkingId = null;
        store.selectedPathId = null;
        hideSelToolbar();
      }
    }
  }

  const chosenId = chosenWs?.levelId || targetLevelId || store.activeLevelId || store.factory.levels?.[0]?.id || 'lv-1';
  const prevId = store.activeLevelId;
  store.activeLevelId = chosenId;
  if (chosenId !== prevId) {
    clearCrossFloorSelection();
  }
  const hasMulti = (store.factory.levels?.length || 1) > 1;
  if (!isWsMode) {
    if (nextViewMode) {
      store.applyLevelViewPreset(nextViewMode);
    } else if (targetLevelId && hasMulti) {
      const chosenLv = store.getLevelById(chosenId);
      const chosenElev = Number(chosenLv?.elevation || 0);
      if (_pickerLevelFlagsTouched) {
        // Giữ nguyên toàn bộ thiết lập Mắt / Mờ do thao tác trong phiên mở menu tầng hiện tại; chỉ đảm bảo tầng đang chọn luôn hiển thị
        if (chosenLv && chosenLv.visible === false) {
          chosenLv.visible = true;
          chosenLv.ghost = false;
          chosenLv._userHidden = false;
          chosenLv._userGhost = false;
        }
        store.levelViewMode = 'custom';
      } else {
        // Vào đúng tầng chọn: ẩn các tầng cao hơn để không che trần, giữ nguyên hiển thị rõ (hoặc trạng thái Mắt/Mờ đã chọn riêng) ở các tầng dưới!
        for (const l of store.factory.levels || []) {
          if (!l) continue;
          const lElev = Number(l.elevation || 0);
          if (l.id === chosenId) {
            l.visible = true;
            l.ghost = false;
            l._userHidden = false;
            l._userGhost = false;
          } else if (lElev > chosenElev + 10) {
            l.visible = false;
            l.ghost = false;
          } else {
            l.visible = l._userHidden ? false : true;
            l.ghost = (!l._userHidden && l._userGhost) ? true : false;
          }
        }
        store.levelViewMode = 'custom';
      }
    } else if (targetLevelId) {
      const chosenLv = store.getLevelById(chosenId);
      if (chosenLv) {
        chosenLv.visible = true;
        chosenLv.ghost = false;
        chosenLv._userHidden = false;
        chosenLv._userGhost = false;
      }
    }
  }
  _pickerLevelFlagsTouched = false;

  editingLevelId = null;
  editingWorkshopId = null;
  scene3d.setFloorPickerHover?.(null);
  hideLevelBarSmooth();
  document.getElementById('btnLevelToggle')?.classList.remove('active', 'picker-open');
  hint(null);

  const flyToChosen = (dur) => {
    if (isWsMode && chosenWs) {
      scene3d.flyToWorkshopFocus?.(chosenWs.id, dur);
    } else {
      scene3d.flyToLevelFocus?.(chosenId, dur);
    }
  };

  // Hạ trạng thái tách lớp NGAY LẬP TỨC để bộ lò xo 60 FPS đồng thời thu tầng/xưởng + hòa trộn độ mờ X-Ray/ẩn (0 khựng, 0 giật biến mất!)
  store.floorPickerOpen = false;
  store._explodedLevels = false;
  syncGroundPlaneToActiveLevel();
  store.emit('visibility');
  renderLevelsBar();
  flyToChosen(560);

  if (isWsMode && targetWorkshopId && chosenWs) {
    const multiLv = (store.factory.levels?.length || 1) > 1;
    toast(`${formatWorkshopDisplayName(chosenWs, multiLv)} (${fmtM(chosenWs.w)}×${fmtM(chosenWs.d)}m)`);
  } else if (targetLevelId) {
    const lv = store.getLevelById(chosenId);
    const dispName = localizeLevelName(lv?.name || 'Tầng 1');
    const lvElev = Number(lv?.elevation || 0);
    const hasLowerGhost = lvElev > 10 && (store.factory.levels || []).some(
      l => l && Number(l.elevation || 0) < lvElev - 10 && store.getUnexplodedLevelDisplayMode(l.id) === 'ghost'
    );
    if (hasLowerGhost) {
      toast(t('lv_entered_toast', { name: dispName, elev: fmtM(lvElev) }));
    } else {
      toast(`${dispName} (+${fmtM(lvElev)}m)`);
    }
  }
}

function toggleFloorStackPicker3D() {
  if (store.floorPickerOpen) {
    closeFloorStackPicker3D(null);
  } else {
    closeAllMenus();
    openFloorStackPicker3D();
  }
}

function renderLevelInlineEditor() {
  const box = document.getElementById('levelInlineEdit');
  if (!box) return;

  if (store.spatialScopeMode === 'workshop') {
    if (!editingWorkshopId) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const ws = store.getWorkshopById(editingWorkshopId);
    if (!ws) {
      editingWorkshopId = null;
      box.classList.add('hidden');
      return;
    }
    const curVal = ws.customName || `${t('workshop_prefix')} ${ws.indexOnLevel}`;
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="lie-row">
        <input type="text" id="inpWsEditName" value="${_escRes(curVal)}" placeholder="${_escRes(t('rename'))}" />
      </div>
      <div class="lie-actions">
        <button type="button" class="lie-btn" id="btnWsEditCancel">${_escRes(t('ie_ff_cancel'))}</button>
        <button type="button" class="lie-btn ok" id="btnWsEditSave">OK</button>
      </div>
    `;
    box.querySelector('#btnWsEditCancel')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      editingWorkshopId = null;
      renderLevelInlineEditor();
    });
    box.querySelector('#btnWsEditSave')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const newName = box.querySelector('#inpWsEditName')?.value?.trim() || '';
      store.renameWorkshop(ws.id, newName);
      editingWorkshopId = null;
      renderLevelsBar();
    });
    return;
  }

  if (!editingLevelId) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const lv = (store.factory.levels || []).find(l => l.id === editingLevelId);
  if (!lv) {
    editingLevelId = null;
    box.classList.add('hidden');
    return;
  }
  const canDelete = (store.factory.levels?.length || 1) > 1;
  const hM = ((Number(lv.height || 4500)) * 0.001).toFixed(1).replace(/\.0$/, '');
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="lie-row">
      <input type="text" id="inpLvEditName" value="${_escRes(lv.name || '')}" placeholder="${_escRes(t('rename'))}" />
      <input type="number" id="inpLvEditHeight" class="lie-h" step="0.1" min="2.4" max="15" value="${hM}" title="${_escRes(t('lv_story_height'))}" />
    </div>
    <div class="lie-actions">
      ${canDelete ? `<button type="button" class="lie-btn del" id="btnLvEditDel">✕</button>` : ''}
      <button type="button" class="lie-btn" id="btnLvEditCancel">${_escRes(t('ie_ff_cancel'))}</button>
      <button type="button" class="lie-btn ok" id="btnLvEditSave">OK</button>
    </div>
  `;
  box.querySelector('#btnLvEditCancel')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    editingLevelId = null;
    renderLevelInlineEditor();
  });
  box.querySelector('#btnLvEditSave')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const newName = box.querySelector('#inpLvEditName')?.value?.trim() || lv.name;
    const rawH = parseFloat((box.querySelector('#inpLvEditHeight')?.value || '4.5').replace(',', '.'));
    const newHMm = Math.max(2400, Math.round((Number.isFinite(rawH) ? rawH : 4.5) * 1000));
    store.updateLevel(lv.id, { name: newName, height: newHMm, storyStepChanged: newHMm !== lv.height });
    editingLevelId = null;
    syncGroundPlaneToActiveLevel();
    renderLevelsBar();
  });
  box.querySelector('#btnLvEditDel')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    store.removeLevel(lv.id);
    editingLevelId = null;
    syncGroundPlaneToActiveLevel();
    renderLevelsBar();
    if (store.floorPickerOpen) scene3d.flyToFloorStackOverview?.(360);
  });
}

const EYE_OFF_SVG = `<svg viewBox="0 0 16 16" class="ico xs" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2l12 12"/><path d="M6.7 6.8a2 2 0 0 0 2.5 2.5"/><path d="M3.6 5.2C2.4 6.2 1.6 7.5 1.4 8c.8 1.9 3.3 4.5 6.6 4.5 1.2 0 2.3-.3 3.3-.9"/><path d="M10.4 5.1A6.6 6.6 0 0 1 14.6 8c-.4.9-1.2 2.1-2.3 3"/></svg>`;
const GHOST_XRAY_SVG = `<svg viewBox="0 0 16 16" class="ico xs" fill="none" stroke="currentColor" stroke-width="1.55"><circle cx="8" cy="8" r="5.4"/><path d="M8 2.6a5.4 5.4 0 0 1 0 10.8z" fill="currentColor" stroke="none" opacity="0.72"/></svg>`;

function renderLevelsBar() {
  const list = document.getElementById('levelList');
  if (!list) return;
  const isWsMode = store.spatialScopeMode === 'workshop';
  const levelsAsc = [...(store.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
  const levelsDesc = [...levelsAsc].reverse();
  const multiLevel = levelsDesc.length > 1;
  const activeLv = store.getActiveLevel();
  const lblActive = document.getElementById('lblActiveLevel');

  // Wave 45D (B5): khi menu tầng đang ẩn và không mở Floor Picker, chỉ cập nhật nhãn chip hiện hành, bỏ qua dựng DOM danh sách ẩn
  const levelBarHidden = Boolean(levelBarPop && levelBarPop.classList.contains('hidden') && !store.floorPickerOpen);
  if (levelBarHidden) {
    if (lblActive) {
      if (isWsMode) {
        const workshopsAsc = store.getWorkshops();
        const actWs = store.getActiveWorkshop();
        lblActive.textContent = actWs ? t('workshop_short_tag', { n: actWs.indexOnLevel }) : formatLevelShortTag(1);
        const btnLv = document.getElementById('btnLevelToggle');
        if (btnLv) {
          const wsTitle = actWs ? formatWorkshopDisplayName(actWs, multiLevel) : localizeLevelName(activeLv?.name || 'Tầng 1');
          btnLv.title = `${wsTitle} (${workshopsAsc.length} ${t('workshop_prefix')})`;
          btnLv.classList.toggle('picker-open', false);
        }
      } else {
        const lvIdx = store.getLevelStoryIndex ? store.getLevelStoryIndex(activeLv?.id) : Math.max(1, levelsAsc.findIndex(l => l.id === activeLv?.id) + 1);
        lblActive.textContent = formatLevelShortTag(lvIdx);
        const btnLv = document.getElementById('btnLevelToggle');
        if (btnLv) {
          btnLv.title = `${localizeLevelName(activeLv?.name || 'Tầng 1')} (+${fmtM(activeLv?.elevation || 0)}m · ${levelsDesc.length} ${t('levels')})`;
          btnLv.classList.toggle('picker-open', false);
        }
      }
    }
    syncLevelContextPill();
    return;
  }

  list.innerHTML = '';
  const scopeSw = document.getElementById('levelScopeSwitch');
  if (scopeSw) {
    scopeSw.dataset.activeScope = isWsMode ? 'workshop' : 'level';
    scopeSw.querySelectorAll('[data-scope-mode]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scopeMode === (isWsMode ? 'workshop' : 'level'));
    });
  }
  const lblAddBtn = document.getElementById('lblAddSpatialBtn');
  if (lblAddBtn) {
    lblAddBtn.textContent = isWsMode ? t('add_workshop') : t('add_level');
  }

  if (isWsMode) {
    const workshopsAsc = store.getWorkshops();
    const multiWs = workshopsAsc.length > 1;
    const actWs = store.getActiveWorkshop();
    if (lblActive) {
      lblActive.textContent = actWs ? t('workshop_short_tag', { n: actWs.indexOnLevel }) : formatLevelShortTag(1);
      const btnLv = document.getElementById('btnLevelToggle');
      if (btnLv) {
        const wsTitle = actWs ? formatWorkshopDisplayName(actWs, multiLevel) : localizeLevelName(activeLv?.name || 'Tầng 1');
        btnLv.title = `${wsTitle} (${workshopsAsc.length} ${t('workshop_prefix')})`;
        btnLv.classList.toggle('picker-open', Boolean(store.floorPickerOpen));
      }
    }

    // Sắp xếp từ tầng cao xuống tầng thấp, trong cùng tầng giữ đúng thứ tự Xưởng 1, 2, 3...
    const wsOrdered = [];
    for (const lv of levelsDesc) {
      for (const ws of workshopsAsc) {
        if (ws.levelId === lv.id) wsOrdered.push(ws);
      }
    }

    for (const ws of wsOrdered) {
      const shortTag = formatWorkshopBadgeTag(ws, multiLevel);
      const dispName = ws.customName || `${t('workshop_prefix')} ${ws.indexOnLevel}`;
      const dispMode = store.getUnexplodedWorkshopDisplayMode(ws.id);
      const isAct = actWs?.id === ws.id;

      const row = document.createElement('div');
      row.className = `lv-row-item${isAct ? ' is-active' : ''}${dispMode === 'ghost' ? ' is-ghost' : ''}${dispMode === 'hidden' ? ' is-hidden' : ''}`;

      const b = document.createElement('button');
      b.type = 'button';
      b.className = `lv-btn ${isAct ? 'active' : ''}`;
      const wsSubTxt = (ws.levelElevMm || 0) > 10
        ? `+${fmtM(ws.levelElevMm)}m · ${fmtM(ws.w)}×${fmtM(ws.d)}m`
        : `${fmtM(ws.w)}×${fmtM(ws.d)}m`;
      b.innerHTML = `<span class="lv-tag-badge">${_escRes(shortTag)}</span><span class="lv-name-txt">${_escRes(dispName)}</span><small>${wsSubTxt}</small>`;
      b.addEventListener('pointerenter', () => {
        if (store.floorPickerOpen) {
          scene3d.setFloorPickerHover?.({ kind: 'workshop', workshopId: ws.id, levelId: ws.levelId });
        }
      });
      b.addEventListener('pointerleave', () => {
        if (store.floorPickerOpen) {
          scene3d.setFloorPickerHover?.(null);
        }
      });
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeFloorStackPicker3D(ws.levelId, null, ws.id);
      });
      row.appendChild(b);

      if (multiWs) {
        const ghostBtn = document.createElement('button');
        ghostBtn.type = 'button';
        ghostBtn.className = `lv-icon-btn lv-ghost-btn${dispMode === 'ghost' ? ' on' : ''}`;
        ghostBtn.title = t('lv_blur_btn_tip');
        ghostBtn.dataset.wsGhost = ws.id;
        ghostBtn.innerHTML = GHOST_XRAY_SVG;
        ghostBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          store.toggleWorkshopGhost(ws.id);
          renderLevelsBar();
        });

        const visBtn = document.createElement('button');
        visBtn.type = 'button';
        visBtn.className = `lv-icon-btn lv-vis-btn${dispMode !== 'hidden' ? ' on' : ''}`;
        visBtn.title = t('lv_vis_btn_tip');
        visBtn.dataset.wsVis = ws.id;
        visBtn.innerHTML = dispMode === 'hidden' ? EYE_OFF_SVG : iconSvg('eye', 'ico xs');
        visBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          store.toggleWorkshopVisible(ws.id);
          renderLevelsBar();
        });

        row.append(ghostBtn, visBtn);
      }

      const roofWsBtn = document.createElement('button');
      roofWsBtn.type = 'button';
      roofWsBtn.className = `lv-icon-btn lv-roof-btn${ws.roofEnabled ? ' on' : ''}`;
      roofWsBtn.title = t('ws_roof_toggle_tip');
      roofWsBtn.dataset.wsRoof = ws.id;
      roofWsBtn.innerHTML = iconSvg('roof', 'ico xs');
      roofWsBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!guardNotViewOnlyShare()) return;
        const r = store.toggleWorkshopRoof(ws.id);
        if (!r) return;
        if (r.blockedByUpperFloor) {
          toast('Xưởng này đã có sàn tầng trên đè kín', true);
          return;
        }
        const curSelSlab = store.selectedSlabId ? (store.factory.slabs || []).find(x => x.id === store.selectedSlabId) : null;
        if (curSelSlab) syncBuildBarToSlab(curSelSlab);
        renderLevelsBar();
        toast(r.roofEnabled
          ? t('ws_roof_closed_toast', { ws: dispName, elev: fmtM(r.roofTopMm) })
          : t('ws_roof_opened_toast', { ws: dispName }));
      });

      const upWsBtn = document.createElement('button');
      upWsBtn.type = 'button';
      upWsBtn.className = 'lv-icon-btn lv-up-ws-btn';
      upWsBtn.title = t('ws_add_upper_tip');
      upWsBtn.dataset.wsAddUpper = ws.id;
      upWsBtn.textContent = '↑';
      upWsBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!guardNotViewOnlyShare()) return;
        const res = store.addUpperWorkshopFromWorkshop(ws.id);
        if (!res) return;
        syncGroundPlaneToActiveLevel();
        renderLevelsBar();
        if (res.created) {
          toast(t('ws_upper_added_toast', { ws: dispName, elev: fmtM(res.elevationMm ?? res.level?.elevation ?? 0) }));
        }
        if (store.floorPickerOpen) {
          scene3d.flyToFloorStackOverview?.(520);
        } else {
          scene3d.flyToWorkshopFocus?.(res.workshopId, 520);
        }
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'lv-edit-btn';
      editBtn.title = t('rename');
      editBtn.innerHTML = '✎';
      editBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!guardNotViewOnlyShare()) return;
        editingWorkshopId = editingWorkshopId === ws.id ? null : ws.id;
        renderLevelInlineEditor();
      });
      row.append(roofWsBtn, upWsBtn, editBtn);
      list.appendChild(row);
    }

    const wsLvBar = document.getElementById('wsTargetLevelBar');
    if (wsLvBar) {
      wsLvBar.innerHTML = '';
      wsLvBar.classList.remove('hidden');
      const storyCountMap = new Map();
      for (const lv of levelsAsc) {
        const sIdx = store.getLevelStoryIndex ? store.getLevelStoryIndex(lv.id) : 1;
        storyCountMap.set(sIdx, (storyCountMap.get(sIdx) || 0) + 1);
      }
      levelsAsc.forEach((lv, i) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        const sIdx = store.getLevelStoryIndex ? store.getLevelStoryIndex(lv.id) : (i + 1);
        const tag = (storyCountMap.get(sIdx) || 0) > 1
          ? `${formatLevelShortTag(sIdx)}·+${fmtM(lv.elevation)}m`
          : formatLevelShortTag(sIdx);
        chip.className = `ws-lv-chip${store.activeLevelId === lv.id ? ' active' : ''}`;
        chip.dataset.wsDrawLv = lv.id;
        chip.title = `${t('ws_draw_on_level_tip', { lv: localizeLevelName(lv.name) })} (+${fmtM(lv.elevation)}m)`;
        chip.textContent = tag;
        chip.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!guardNotViewOnlyShare()) return;
          closeFloorStackPicker3D(lv.id);
          setWorkspaceMode('furnish');
          layoutCfg.drawFloor = true;
          syncLayoutPaneUI();
          setBuildTool(layoutCfg.drawWall ? 'room' : 'slab');
          renderLevelsBar();
        });
        wsLvBar.appendChild(chip);
      });
      const maxStoryNow = Math.max(1, ...levelsAsc.map(lv => (store.getLevelStoryIndex ? store.getLevelStoryIndex(lv.id) : 1)));
      const addTopChip = document.createElement('button');
      addTopChip.type = 'button';
      addTopChip.className = 'ws-lv-chip add-top';
      addTopChip.dataset.wsDrawNewTop = '1';
      addTopChip.title = t('ws_draw_new_top_tip');
      addTopChip.textContent = `+${formatLevelShortTag(maxStoryNow + 1)}`;
      addTopChip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!guardNotViewOnlyShare()) return;
        const newLv = store.addEmptyUpperLevel();
        closeFloorStackPicker3D(newLv.id);
        setWorkspaceMode('furnish');
        layoutCfg.drawFloor = true;
        syncLayoutPaneUI();
        setBuildTool(layoutCfg.drawWall ? 'room' : 'slab');
        renderLevelsBar();
      });
      wsLvBar.appendChild(addTopChip);
    }

    renderLevelInlineEditor();
    syncLevelContextPill();
    return;
  }

  document.getElementById('wsTargetLevelBar')?.classList.add('hidden');

  if (lblActive) {
    const lvIdx = store.getLevelStoryIndex ? store.getLevelStoryIndex(activeLv?.id) : Math.max(1, levelsAsc.findIndex(l => l.id === activeLv?.id) + 1);
    lblActive.textContent = formatLevelShortTag(lvIdx);
    const btnLv = document.getElementById('btnLevelToggle');
    if (btnLv) {
      btnLv.title = `${localizeLevelName(activeLv?.name || 'Tầng 1')} (+${fmtM(activeLv?.elevation || 0)}m · ${levelsDesc.length} ${t('levels')})`;
      btnLv.classList.toggle('picker-open', Boolean(store.floorPickerOpen));
    }
  }

  for (const lv of levelsDesc) {
    const idx = store.getLevelStoryIndex ? store.getLevelStoryIndex(lv.id) : Math.max(1, levelsAsc.findIndex(x => x.id === lv.id) + 1);
    const shortTag = formatLevelShortTag(idx);
    const dispMode = store.getUnexplodedLevelDisplayMode(lv.id);
    const isAct = store.activeLevelId === lv.id;

    const row = document.createElement('div');
    row.className = `lv-row-item${isAct ? ' is-active' : ''}${dispMode === 'ghost' ? ' is-ghost' : ''}${dispMode === 'hidden' ? ' is-hidden' : ''}`;

    const b = document.createElement('button');
    b.type = 'button';
    b.className = `lv-btn ${isAct ? 'active' : ''}`;
    const dispLvName = localizeLevelName(lv.name);
    b.innerHTML = `<span class="lv-tag-badge">${_escRes(shortTag)}</span><span class="lv-name-txt">${_escRes(dispLvName)}</span><small>+${fmtM(lv.elevation)}m</small>`;
    b.addEventListener('pointerenter', () => {
      if (store.floorPickerOpen) {
        scene3d.setFloorPickerHover?.({ kind: 'level', levelId: lv.id });
      }
    });
    b.addEventListener('pointerleave', () => {
      if (store.floorPickerOpen) {
        scene3d.setFloorPickerHover?.(null);
      }
    });
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeFloorStackPicker3D(lv.id);
    });
    row.appendChild(b);

    if (multiLevel) {
      const ghostBtn = document.createElement('button');
      ghostBtn.type = 'button';
      ghostBtn.className = `lv-icon-btn lv-ghost-btn${dispMode === 'ghost' ? ' on' : ''}`;
      ghostBtn.title = t('lv_blur_btn_tip');
      ghostBtn.setAttribute('aria-label', `${t('lv_blur_btn_tip')} ${dispLvName}`);
      ghostBtn.dataset.lvGhost = lv.id;
      ghostBtn.innerHTML = GHOST_XRAY_SVG;
      ghostBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        _pickerLevelFlagsTouched = true;
        store.toggleLevelGhost(lv.id);
        syncGroundPlaneToActiveLevel();
        renderLevelsBar();
      });

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = `lv-icon-btn lv-vis-btn${dispMode !== 'hidden' ? ' on' : ''}`;
      visBtn.title = t('lv_vis_btn_tip');
      visBtn.setAttribute('aria-label', `${t('lv_vis_btn_tip')} ${dispLvName}`);
      visBtn.dataset.lvVis = lv.id;
      visBtn.innerHTML = dispMode === 'hidden' ? EYE_OFF_SVG : iconSvg('eye', 'ico xs');
      visBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        _pickerLevelFlagsTouched = true;
        store.toggleLevelVisible(lv.id);
        syncGroundPlaneToActiveLevel();
        renderLevelsBar();
      });

      row.append(ghostBtn, visBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lv-edit-btn';
    editBtn.title = t('rename');
    editBtn.innerHTML = '✎';
    editBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!guardNotViewOnlyShare()) return;
      editingLevelId = editingLevelId === lv.id ? null : lv.id;
      renderLevelInlineEditor();
    });

    row.appendChild(editBtn);
    list.appendChild(row);
  }

  renderLevelInlineEditor();
  syncLevelContextPill();
}

document.getElementById('levelScopeSwitch')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-scope-mode]');
  if (!btn) return;
  e.stopPropagation();
  const nextMode = btn.dataset.scopeMode === 'workshop' ? 'workshop' : 'level';
  if (store.spatialScopeMode === nextMode) return;
  editingLevelId = null;
  editingWorkshopId = null;
  scene3d.setFloorPickerHover?.(null);
  store.setSpatialScopeMode(nextMode);
  syncGroundPlaneToActiveLevel();
  renderLevelsBar();
  if (store.floorPickerOpen) {
    scene3d.flyToFloorStackOverview?.(540);
    hint(nextMode === 'workshop' ? t('ws_picker_hint') : t('lv_picker_hint'));
  }
});

document.getElementById('btnAddLevel')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!guardNotViewOnlyShare()) return;
  if (store.spatialScopeMode === 'workshop') {
    closeFloorStackPicker3D(store.activeLevelId);
    setWorkspaceMode('furnish');
    layoutCfg.drawFloor = true;
    syncLayoutPaneUI();
    setBuildTool(layoutCfg.drawWall ? 'room' : 'slab');
    toast(t('opt_floor_hint'));
    return;
  }
  const wasPicker = Boolean(store.floorPickerOpen);
  const lv = store.addCoaxialLevel({ activateNow: !wasPicker });
  if (wasPicker) {
    scene3d.flyToFloorStackOverview?.(540);
  } else {
    store.applyLevelViewPreset('cutaway');
    syncGroundPlaneToActiveLevel();
    scene3d.flyToLevelFocus?.(lv.id, 540);
  }
  renderLevelsBar();
  toast(t('lv_added_toast', { name: localizeLevelName(lv.name), elev: fmtM(lv.elevation) }));
});

// ==================== BIND THANH CÔNG CỤ XÂY MẶT BẰNG & LOẠI SÀN ====================
function initBuildToolbar() {
  const modeSw = document.getElementById('modeSwitch');
  modeSw.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => setWorkspaceMode(btn.dataset.ws));
  });
  let swStartX = null;
  modeSw.addEventListener('pointerdown', (e) => { swStartX = e.clientX; });
  modeSw.addEventListener('pointerup', (e) => {
    if (swStartX === null) return;
    const dx = e.clientX - swStartX;
    swStartX = null;
    if (Math.abs(dx) < 34) return;
    const order = ['furnish', 'sim', 'present'];
    const cur = order.indexOf(workspaceMode);
    const next = Math.max(0, Math.min(order.length - 1, cur + (dx > 0 ? 1 : -1)));
    if (next !== cur) setWorkspaceMode(order[next]);
  });
  requestAnimationFrame(updateModeSliderThumb);

  function populateLayoutDropdowns() {
    const fillSurf = (id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const cur = el.value || 'tile';
      el.innerHTML = FLOOR_SURFACE_TYPES.map(s => `<option value="${s.id}">${getSurfaceName(s.id)}</option>`).join('');
      el.value = cur;
    };
    const fill5s = (id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const cur = el.value || 'yellow_zone';
      el.innerHTML = FLOOR_MARKING_TYPES.map(m => `<option value="${m.id}">${getMarkingName(m.id)}</option>`).join('');
      el.value = cur;
    };
    fillSurf('selFloorSurface');
    fillSurf('selEditFloorSurface');
    fill5s('sel5sType');
    fill5s('selEdit5sType');
  }
  window.__refreshLayoutDropdowns = populateLayoutDropdowns;
  populateLayoutDropdowns();

  // Cột trái trong Tab Mặt bằng (#trayLayoutPane): CHỈ CÓ 2 MỤC (Sàn & Vạch 5S)
  // Chọn mục chỉ đổi phần thiết lập bên phải, KHÔNG tự kích hoạt vẽ khi cửa sổ đang mở!
  document.querySelectorAll('#layoutNavList .bnav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeLayoutCat = btn.dataset.lcat === 'marking' ? 'marking' : 'floor';
      syncLayoutPaneUI();
    });
  });

  // Nút bật/tắt sáng viền: Vẽ sàn & Vẽ tường (có thể bật 1 hoặc bật CẢ HAI cùng lúc!)
  document.getElementById('btnOptDrawFloor')?.addEventListener('click', () => {
    layoutCfg.drawFloor = !layoutCfg.drawFloor;
    syncLayoutPaneUI();
  });
  document.getElementById('btnOptDrawWall')?.addEventListener('click', () => {
    layoutCfg.drawWall = !layoutCfg.drawWall;
    syncLayoutPaneUI();
  });

  // Nút bật sáng viền trong mục Vạch 5S: Ô vạch 5S hoặc Lối đi Vàng
  document.getElementById('btnOptMarkZone')?.addEventListener('click', () => {
    layoutCfg.markMode = 'zone_5s';
    syncLayoutPaneUI();
  });
  document.getElementById('btnOptMarkAisle')?.addEventListener('click', () => {
    layoutCfg.markMode = 'aisle_5s';
    syncLayoutPaneUI();
  });

  // Nút VẼ (Draw) cho Sàn / Tường: thu gọn cửa sổ Danh mục ngay và bắt đầu vẽ theo tùy chọn đã chọn!
  document.getElementById('btnStartLayoutDraw')?.addEventListener('click', () => {
    if (!layoutCfg.drawFloor && !layoutCfg.drawWall) {
      toast(t('pick_one_draw_opt'), true);
      return;
    }
    const wantTool = (layoutCfg.drawFloor && layoutCfg.drawWall)
      ? 'room'
      : (layoutCfg.drawFloor ? 'slab' : 'wall');
    setBuildTool(wantTool);
  });

  // Nút VẼ (Draw) cho Vạch 5S / Lối đi Vàng: thu gọn cửa sổ Danh mục ngay và bắt đầu vẽ!
  document.getElementById('btnStartMarkingDraw')?.addEventListener('click', () => {
    setBuildTool(layoutCfg.markMode === 'aisle_5s' ? 'aisle_5s' : 'zone_5s');
  });

  // Nút Xong (Esc) trên thanh nổi nhẹ khi đang vẽ
  document.getElementById('btnStopDrawTool')?.addEventListener('click', () => {
    setBuildTool(null);
  });

  // Đồng bộ chọn loại bề mặt sàn trong form Vẽ mới
  const surfSel = document.getElementById('selFloorSurface');
  surfSel?.addEventListener('change', () => {
    const def = FLOOR_SURFACE_TYPES.find(x => x.id === surfSel.value);
    if (def) {
      const col = document.getElementById('inpFloorColor');
      if (col) col.value = def.defaultColor;
    }
    syncLayoutPaneUI();
  });

  // Swatches chọn loại vạch 5S (dùng chung helper cho cả Form Vẽ mới & Popup Sửa)
  const buildSwatches = (containerId, onPick) => {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = FLOOR_MARKING_TYPES.map(m => {
      const bg = m.stripe === 'red_white'
        ? 'repeating-linear-gradient(45deg,#ef4444 0 5px,#f8fafc 5px 10px)'
        : m.stripe === 'yellow_black'
          ? 'repeating-linear-gradient(45deg,#facc15 0 5px,#0f172a 5px 10px)'
          : m.borderColor;
      return `<button type="button" class="fives-swatch-btn" data-mtype="${m.id}" title="${getMarkingName(m.id)}" style="background:${bg}"></button>`;
    }).join('');
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('.fives-swatch-btn');
      if (btn) onPick(btn.dataset.mtype);
    });
  };

  const sel5sType = document.getElementById('sel5sType');
  buildSwatches('fiveSSwatches', (typeId) => {
    if (sel5sType) sel5sType.value = typeId;
    sync5sSwatchesActive(typeId, 'fiveSSwatches');
  });
  sel5sType?.addEventListener('change', () => sync5sSwatchesActive(sel5sType.value, 'fiveSSwatches'));
  sync5sSwatchesActive(sel5sType?.value || 'yellow_zone', 'fiveSSwatches');

  // Nút nhập kích thước trực tiếp (Sàn / Ô 5S)
  const btnTypeSlabEl = document.getElementById('btnTypeSlabSize');
  btnTypeSlabEl?.addEventListener('click', async () => {
    const ans = await popups.prompt({
      title: t('prompt_slab_size_title'),
      defaultValue: '18 x 12',
      placeholder: '18 x 12',
      okText: t('btn_confirm_ok'),
      cancelText: t('btn_cancel'),
      anchorEl: btnTypeSlabEl
    });
    if (!ans) return;
    const nums = ans.replace(/,/g, '.').split(/[x×*\s]+/).map(Number).filter(n => n >= 0.5);
    if (nums.length < 2) { toast('18 x 12', true); return; }
    const prevTool = buildTool;
    buildTool = (layoutCfg.drawFloor && layoutCfg.drawWall) ? 'room' : 'slab';
    commitSlabOrRoom({ x: 0, y: 0 }, { x: Math.round(nums[0] * 1000), y: Math.round(nums[1] * 1000) });
    buildTool = prevTool;
    collapseTrayForDrawing();
    scene3d.frameVisibleOrSelected(false, false);
  });

  const btnType5sEl = document.getElementById('btnType5sSize');
  btnType5sEl?.addEventListener('click', async () => {
    const ans = await popups.prompt({
      title: t('prompt_5s_size_title'),
      defaultValue: '4 x 2.4',
      placeholder: '4 x 2.4',
      okText: t('btn_confirm_ok'),
      cancelText: t('btn_cancel'),
      anchorEl: btnType5sEl
    });
    if (!ans) return;
    const nums = ans.replace(/,/g, '.').split(/[x×*\s]+/).map(Number).filter(n => n >= 0.25);
    if (nums.length < 2) { toast('4 x 2.4', true); return; }
    const prevTool = buildTool;
    buildTool = 'zone_5s';
    commitSlabOrRoom({ x: 0, y: 0 }, { x: Math.round(nums[0] * 1000), y: Math.round(nums[1] * 1000) });
    buildTool = prevTool;
    collapseTrayForDrawing();
    scene3d.frameVisibleOrSelected(false, false);
  });

  // ==================== POPUP SỬA MẶT BẰNG KHI NHẤP ĐÚP CHUỘT TRÁI (#archEditPop) ====================
  document.getElementById('btnCloseArchEdit')?.addEventListener('click', () => setBuildTool(null));

  const editSurfSel = document.getElementById('selEditFloorSurface');
  const applyEditSlabCfg = () => {
    document.getElementById('editTileSizeWrap')?.classList.toggle('hidden', editSurfSel?.value !== 'tile');
    if (store.selectedSlabId) {
      store.updateSlab(store.selectedSlabId, currentFloorSpecFromUI(true));
    }
  };
  editSurfSel?.addEventListener('change', () => {
    const def = FLOOR_SURFACE_TYPES.find(x => x.id === editSurfSel.value);
    if (def) {
      const c = document.getElementById('inpEditFloorColor');
      if (c) c.value = def.defaultColor;
    }
    applyEditSlabCfg();
  });
  ['inpEditTileW', 'inpEditTileL', 'inpEditFloorColor'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', applyEditSlabCfg);
  });
  const applyEditSlabSize = () => {
    if (!store.selectedSlabId) return;
    const wM = Math.max(0.5, parseFloat(document.getElementById('inpEditSlabWM')?.value) || 6);
    const dM = Math.max(0.5, parseFloat(document.getElementById('inpEditSlabDM')?.value) || 4);
    store.updateSlab(store.selectedSlabId, { w: Math.round(wM * 1000), d: Math.round(dM * 1000) });
    const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
    if (s) syncBuildBarToSlab(s);
  };
  document.getElementById('inpEditSlabWM')?.addEventListener('change', applyEditSlabSize);
  document.getElementById('inpEditSlabDM')?.addEventListener('change', applyEditSlabSize);
  document.getElementById('inpEditSlabZM')?.addEventListener('change', (e) => {
    if (!store.selectedSlabId) return;
    const zM = Math.max(0, Math.min(12, parseFloat(e.target.value) || 0));
    store.updateSlab(store.selectedSlabId, { z: Math.round(zM * 1000) });
    const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
    if (s) syncBuildBarToSlab(s);
    renderLevelsBar();
  });
  document.getElementById('inpEditSlabText')?.addEventListener('change', (e) => {
    if (!store.selectedSlabId) return;
    store.updateSlab(store.selectedSlabId, { floorLabel: String(e.target.value || '').trim() });
  });
  document.getElementById('btnRotEditSlabText')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
    if (!s) return;
    const nextRot = ((s.floorLabelRot || 0) + 90) % 360;
    store.updateSlab(store.selectedSlabId, { floorLabelRot: nextRot });
    toast(`↻ ${nextRot}°`);
  });
  document.getElementById('btnMergeEditSlab')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    const res = store.booleanUnionSlabWithNeighbors(store.selectedSlabId, true, 260);
    if (res.fusedCount > 0 || res.linkedCount > 0) {
      const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
      syncBuildBarToSlab(s);
      renderLevelsBar();
      if (res.fusedCount > 0) {
        toast(`🧲 Cộng khối: đã gộp ${res.fusedCount + 1} tấm giữ nguyên hình dáng`);
      } else {
        toast(`🔗 Đã liên kết ${res.linkedCount + 1} tấm thành 1 Xưởng (khác chất liệu)`);
      }
    } else {
      toast('Không có tấm sàn cùng cao độ nằm sát cạnh hoặc đè nhau để cộng khối', true);
    }
  });
  document.getElementById('btnSubtractEditSlab')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    const res = store.booleanSubtractSlabFromNeighbors(store.selectedSlabId, true);
    if (res.affectedCount > 0) {
      const s = store.selectedSlabId ? (store.factory.slabs || []).find(x => x.id === store.selectedSlabId) : null;
      syncBuildBarToSlab(s);
      renderLevelsBar();
      toast(`✂️ Trừ khối: đã cắt trên ${res.affectedCount} tấm sàn${res.createdPieces > 0 ? ` (tách thành +${res.createdPieces} mảnh)` : ''}`);
    } else {
      toast('Cần đặt tấm sàn cắt đè lên ít nhất 1 tấm sàn khác cùng tầng và cùng cao độ', true);
    }
  });
  document.getElementById('btnUnmergeEditSlab')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    if (store.unmergeSlabWorkshop(store.selectedSlabId, true)) {
      const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
      syncBuildBarToSlab(s);
      renderLevelsBar();
      toast(t('ws_unmerged_toast'));
    }
  });
  document.getElementById('btnToggleEditSlabRoof')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
    if (!s) return;
    const wsId = store.resolveWorkshopIdForSlab?.(s);
    if (!wsId) return;
    const ws = store.getWorkshopById?.(wsId);
    const r = store.toggleWorkshopRoof(wsId);
    if (!r) return;
    if (r.blockedByUpperFloor) {
      toast('Xưởng này đã có sàn tầng trên đè kín', true);
      return;
    }
    const dispName = ws?.customName || s.name || t('workshop_prefix');
    syncBuildBarToSlab(s);
    renderLevelsBar();
    toast(r.roofEnabled
      ? t('ws_roof_closed_toast', { ws: dispName, elev: fmtM(r.roofTopMm) })
      : t('ws_roof_opened_toast', { ws: dispName }));
  });
  document.getElementById('selEditSlabRoofStyle')?.addEventListener('change', (e) => {
    if (!store.selectedSlabId) return;
    const s = (store.factory.slabs || []).find(x => x.id === store.selectedSlabId);
    if (!s) return;
    const wsId = store.resolveWorkshopIdForSlab?.(s);
    if (!wsId) return;
    store.setWorkshopRoofStyle(wsId, e.target.value === 'metal' ? 'metal' : 'flat');
    syncBuildBarToSlab(s);
    renderLevelsBar();
  });
  document.getElementById('btnDeleteEditSlab')?.addEventListener('click', () => {
    if (!store.selectedSlabId) return;
    store.deleteSlab(store.selectedSlabId);
    setBuildTool(null);
    toast(t('delete'));
  });

  // Popup sửa Ô Vạch 5S
  const editSel5s = document.getElementById('selEdit5sType');
  const applyEdit5sType = (typeId) => {
    if (editSel5s) editSel5s.value = typeId;
    sync5sSwatchesActive(typeId, 'editFiveSSwatches');
    if (!store.selectedMarkingId) return;
    const spec = FLOOR_MARKING_BY_ID[typeId] || FLOOR_MARKING_TYPES[0];
    const curLbl = String(document.getElementById('inpEdit5sLabel')?.value || '').trim();
    store.updateFloorMarking(store.selectedMarkingId, {
      markingType: typeId,
      name: `${spec.short}${curLbl ? ` [${curLbl}]` : ''}`
    });
  };
  buildSwatches('editFiveSSwatches', applyEdit5sType);
  editSel5s?.addEventListener('change', () => applyEdit5sType(editSel5s.value));
  document.getElementById('inpEdit5sLabel')?.addEventListener('change', (e) => {
    if (!store.selectedMarkingId) return;
    const fm = (store.factory.floorMarkings || []).find(x => x.id === store.selectedMarkingId);
    const spec = FLOOR_MARKING_BY_ID[fm?.markingType] || FLOOR_MARKING_TYPES[0];
    const lbl = String(e.target.value || '').trim();
    store.updateFloorMarking(store.selectedMarkingId, {
      label: lbl,
      name: `${spec.short}${lbl ? ` [${lbl}]` : ''}`
    });
  });
  document.getElementById('inpEdit5sText')?.addEventListener('change', (e) => {
    if (!store.selectedMarkingId) return;
    store.updateFloorMarking(store.selectedMarkingId, { floorLabel: String(e.target.value || '').trim() });
  });
  const syncTaktBadge = (inpId, lblId) => {
    const uph = Math.max(0, Math.round(Number(document.getElementById(inpId)?.value) || 0));
    const lbl = document.getElementById(lblId);
    if (lbl) {
      const tk = computeTaktSecFromUph(uph);
      lbl.textContent = tk ? `Takt: ${tk}s` : 'Takt: —';
    }
    return uph;
  };
  document.getElementById('inp5sTargetUph')?.addEventListener('input', () => syncTaktBadge('inp5sTargetUph', 'lbl5sTakt'));
  document.getElementById('inpEdit5sTargetUph')?.addEventListener('input', () => syncTaktBadge('inpEdit5sTargetUph', 'lblEdit5sTakt'));
  document.getElementById('inpEdit5sTargetUph')?.addEventListener('change', () => {
    if (!store.selectedMarkingId) return;
    const uph = syncTaktBadge('inpEdit5sTargetUph', 'lblEdit5sTakt');
    const fm = (store.factory.floorMarkings || []).find(x => x.id === store.selectedMarkingId);
    if (!fm) return;
    store.updateFloorMarking(fm.id, { targetUph: uph });
    const lIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
    const hit = lIdx.resolvePointLine(fm.x + fm.w * 0.5, fm.y + fm.d * 0.5, fm.levelId || 'lv-1', 100);
    if (hit?.lineKey && uph > 0) {
      const updatedN = store.setLineTargetUph(hit.lineKey, uph, false, false);
      toast(`⚡ UPH ${hit.lineCode}: ${uph} sp/h → Takt ${computeTaktSecFromUph(uph)}s (đồng bộ ${updatedN} trạm)`);
    } else if (uph === 0) {
      toast('Đã bỏ giới hạn UPH mục tiêu cho ô vạch này');
    }
  });
  document.getElementById('btnRotEdit5sText')?.addEventListener('click', () => {
    if (!store.selectedMarkingId) return;
    const fm = (store.factory.floorMarkings || []).find(x => x.id === store.selectedMarkingId);
    if (!fm) return;
    const nextRot = ((fm.floorLabelRot || 0) + 90) % 360;
    store.updateFloorMarking(store.selectedMarkingId, { floorLabelRot: nextRot });
    toast(`↻ ${nextRot}°`);
  });
  const applyEdit5sSize = () => {
    if (!store.selectedMarkingId) return;
    const wM = Math.max(0.25, parseFloat(document.getElementById('inpEdit5sWM')?.value) || 2.4);
    const dM = Math.max(0.25, parseFloat(document.getElementById('inpEdit5sDM')?.value) || 1.8);
    store.updateFloorMarking(store.selectedMarkingId, { w: Math.round(wM * 1000), d: Math.round(dM * 1000) });
    const fm = (store.factory.floorMarkings || []).find(x => x.id === store.selectedMarkingId);
    if (fm) syncBuildBarTo5s(fm, null);
  };
  document.getElementById('inpEdit5sWM')?.addEventListener('change', applyEdit5sSize);
  document.getElementById('inpEdit5sDM')?.addEventListener('change', applyEdit5sSize);
  document.getElementById('btnMergeEdit5s')?.addEventListener('click', () => {
    if (!store.selectedMarkingId) return;
    const n = store.mergeFloorMarkingWithNeighbors(store.selectedMarkingId, true, true, 260);
    if (n > 0) {
      const fm = (store.factory.floorMarkings || []).find(x => x.id === store.selectedMarkingId);
      syncBuildBarTo5s(fm, null);
      toast(`🧲 ${t('merge')} (${n + 1})`);
    } else {
      toast('Không có ô vạch 5S cùng loại nằm sát cạnh', true);
    }
  });
  document.getElementById('btnDeleteEdit5s')?.addEventListener('click', () => {
    deleteSelected();
    setBuildTool(null);
  });

  // Popup sửa Lối đi Vàng
  document.getElementById('selEditAisleDir')?.addEventListener('change', (e) => {
    const pt = store.selectedPathId ? (store.factory.paths || []).find(x => x.id === store.selectedPathId) : null;
    if (!pt) return;
    store.snapshot();
    pt.flowDir = e.target.value;
    store.emit('geometry');
  });
  document.getElementById('inpEditAisleWidthM')?.addEventListener('change', (e) => {
    const pt = store.selectedPathId ? (store.factory.paths || []).find(x => x.id === store.selectedPathId) : null;
    if (!pt) return;
    const wM = Math.max(0.6, Math.min(8, parseFloat(e.target.value) || 1.5));
    store.snapshot();
    pt.width = Math.round(wM * 1000);
    store.emit('geometry');
  });
  document.getElementById('inpEditAisleText')?.addEventListener('change', (e) => {
    const pt = store.selectedPathId ? (store.factory.paths || []).find(x => x.id === store.selectedPathId) : null;
    if (!pt || pt.kind === 'wall') return;
    store.snapshot();
    pt.floorLabel = String(e.target.value || '').trim();
    store.emit('geometry');
  });
  document.getElementById('btnRotEditAisleText')?.addEventListener('click', () => {
    const pt = store.selectedPathId ? (store.factory.paths || []).find(x => x.id === store.selectedPathId) : null;
    if (!pt || pt.kind === 'wall') return;
    store.snapshot();
    pt.floorLabelRot = ((pt.floorLabelRot || 0) + 90) % 360;
    store.emit('geometry');
    toast(`↻ ${pt.floorLabelRot}°`);
  });
  const mergeSelectedPath = () => {
    if (!store.selectedPathId) return;
    const n = store.mergePathWithNeighbors(store.selectedPathId, 320, true);
    if (n > 0) toast(`🧲 ${t('merge')} (${n + 1})`);
    else toast('Không có đoạn chạm đầu mút để gộp', true);
  };
  document.getElementById('btnMergeEditAisle')?.addEventListener('click', mergeSelectedPath);
  document.getElementById('btnDeleteEditAisle')?.addEventListener('click', () => { deleteSelected(); setBuildTool(null); });

  // Popup sửa Tường
  document.getElementById('inpEditWallHeightM')?.addEventListener('change', (e) => {
    const pt = store.selectedPathId ? (store.factory.paths || []).find(x => x.id === store.selectedPathId) : null;
    if (!pt || pt.kind !== 'wall') return;
    const hM = Math.max(0.5, Math.min(15, parseFloat(e.target.value) || 3.6));
    store.snapshot();
    pt.height = Math.round(hM * 1000);
    store.syncUpperLevelsToWallHeight?.(pt.levelId || 'lv-1', pt);
    syncGroundPlaneToActiveLevel();
    renderLevelsBar();
    store.emit('geometry');
  });
  document.getElementById('btnMergeEditWall')?.addEventListener('click', mergeSelectedPath);
  document.getElementById('btnDeleteEditWall')?.addEventListener('click', () => { deleteSelected(); setBuildTool(null); });
}
initBuildToolbar();

// ==================== KHAY ĐỒ CHUỘT PHẢI: 2 TAB RÕ RÀNG (THIẾT BỊ & MẶT BẰNG) ====================
function getTrayTabs() {
  return [
    { id: 'all', name: t('tab_equipment'), ico: 'grid' },
    { id: 'floor', name: t('tab_layout'), ico: 'partRoom' }
  ];
}

function matchesSearch(tpl, q) {
  if (!q) return true;
  const locFull = getLocalizedAssetName(tpl, false);
  const locShort = getLocalizedAssetName(tpl, true);
  const hay = [tpl.name, locFull, locShort, tpl.assetId, tpl.libCategory, ...(tpl.tags || [])].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

const GROUP_ICON_KEYS = {
  1: 'partTote', 2: 'partForklift', 3: 'cube', 4: 'partLifter', 5: 'partConveyor',
  6: 'partBench', 7: 'partOperator', 8: 'partRack', 9: 'partStopper', 10: 'partWall'
};

function isCrossListedInVehicleGroup(tpl) {
  const aid = String(tpl?.assetId || '');
  return aid === 'OPR_MULTI_LOGISTICS_01' || aid === 'FAC_FREIGHT_ELEVATOR_01';
}

function isOfficeCatalogItem(tpl) {
  if (!tpl) return false;
  return Boolean(tpl.officeTag || tpl.domain === 'office' || /^FAC_OFFICE_/.test(String(tpl.assetId || '')));
}

function renderGroupFilterRow() {
  const row = document.getElementById('groupFilterRow');
  const isCtx = document.getElementById('tray')?.classList.contains('tray-context-mode');
  const show = !trayCollapsed && activeTab !== 'floor' && (activeTab === 'all' || isCtx);
  row.classList.toggle('hidden', !show);
  if (!show) return;

  const allCatalog = store.getAllCatalog().filter(tpl => !(tpl.assetId && HIDDEN_CATALOG_ASSET_IDS.has(tpl.assetId)));
  const counts = new Map();
  let officeCnt = 0;
  for (const tItem of allCatalog) {
    const gid = Number(tItem.groupId || 0);
    counts.set(gid, (counts.get(gid) || 0) + 1);
    if (gid !== 2 && isCrossListedInVehicleGroup(tItem)) {
      counts.set(2, (counts.get(2) || 0) + 1);
    }
    if (isOfficeCatalogItem(tItem)) officeCnt += 1;
  }

  row.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `group-chip ${activeGroupFilter === 0 ? 'active' : ''}`;
  allBtn.textContent = `${t('all_items')} (${allCatalog.length})`;
  allBtn.addEventListener('click', () => { activeGroupFilter = 0; renderTray(); });
  row.appendChild(allBtn);

  for (const g of ASSET_GROUPS) {
    const cnt = counts.get(g.id) || 0;
    const gLabel = getGroupLabel(g.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `group-chip ${activeGroupFilter === g.id ? 'active' : ''}`;
    b.innerHTML = `${iconSvg(GROUP_ICON_KEYS[g.id] || 'cube', 'ico sm')} ${gLabel} <span style="opacity:.7">(${cnt})</span>`;
    b.title = `${gLabel} (${cnt})`;
    b.addEventListener('click', () => { activeGroupFilter = g.id; renderTray(); });
    row.appendChild(b);
  }

  const offBtn = document.createElement('button');
  offBtn.type = 'button';
  offBtn.className = `group-chip ${activeGroupFilter === 'office' ? 'active' : ''}`;
  offBtn.innerHTML = `${iconSvg('partBench', 'ico sm')} ${t('group_office')} <span style="opacity:.7">(${officeCnt})</span>`;
  offBtn.title = `${t('group_office')} (${officeCnt})`;
  offBtn.addEventListener('click', () => { activeGroupFilter = 'office'; renderTray(); });
  row.appendChild(offBtn);
}

function renderTray() {
  if (activeTab !== 'all' && activeTab !== 'floor') activeTab = 'all';

  const tabs = document.getElementById('trayTabs');
  tabs.innerHTML = '';
  for (const tb of getTrayTabs()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tray-tab ${activeTab === tb.id ? 'active' : ''}`;
    b.dataset.trayTab = tb.id;
    b.innerHTML = `${iconSvg(tb.ico, 'ico sm')} ${tb.name}`;
    b.addEventListener('click', () => {
      activeTab = tb.id;
      renderTray();
    });
    tabs.appendChild(b);
  }

  const isLayoutTab = activeTab === 'floor';
  document.getElementById('trayEquipSplit')?.classList.toggle('hidden', isLayoutTab);
  document.getElementById('trayLayoutPane')?.classList.toggle('hidden', !isLayoutTab);
  document.getElementById('traySearchWrap')?.classList.toggle('hidden', isLayoutTab);

  renderGroupFilterRow();
  syncLayoutPaneUI();

  if (isLayoutTab) return;

  const box = document.getElementById('trayItems');
  box.innerHTML = '';
  box.classList.remove('floor-tab-grid');
  const q = searchQuery.trim().toLowerCase();

  const list = store.getAllCatalog().filter(tpl => {
    if (tpl.assetId && HIDDEN_CATALOG_ASSET_IDS.has(tpl.assetId)) return false;
    if (!matchesSearch(tpl, q)) return false;
    if (q) return true;
    if (activeGroupFilter === 'office') return isOfficeCatalogItem(tpl);
    return (
      activeGroupFilter === 0 ||
      Number(tpl.groupId) === activeGroupFilter ||
      (activeGroupFilter === 2 && isCrossListedInVehicleGroup(tpl))
    );
  });

  if (!list.length) {
    box.innerHTML = `
      <div class="tray-empty">
        <span>${t('no_parts_here')}</span>
        <button class="import-btn" type="button" id="btnEmptyImport">${iconSvg('plus', 'ico sm')} ${t('import_cad')}</button>
      </div>
    `;
    document.getElementById('btnEmptyImport')?.addEventListener('click', () => importer.openPicker());
    return;
  }

  for (const tpl of list) {
    const card = document.createElement('div');
    card.className = 'item-card part-card';
    card.dataset.tpl = tpl.tplId;
    if (tpl.assetId) card.dataset.assetId = tpl.assetId;
    const isBatch = Boolean(tpl.isBatchOp || tpl.assetId === BATCH_OP_ASSET_ID);
    const shortTitle = isBatch ? getLocalizedAssetName(tpl, true) : compactCatalogTitle(tpl);
    const fullName = getLocalizedAssetName(tpl, false) || tpl.name;
    card.title = isBatch
      ? `${t('batch_op_name')} — ${t('toast_batch_op_hint')}`
      : `${fullName} (${fmtM(tpl.l)}×${fmtM(tpl.w)}×${fmtM(tpl.h)} m)${tpl.stackable ? ` • ${t('toast_stackable_hint')}` : ''}`;

    const cachedThumb = studioThumbRenderer.getCached(tpl);
    const safeColor = _escRes(tpl.color || '#38bdf8');
    const delBtn = tpl.libId
      ? `<button class="item-del" data-del-lib="${_escRes(tpl.libId)}" title="Xóa khỏi thư viện">✕</button>`
      : '';
    const batchTag = isBatch ? `<span class="part-batch-tag">×N</span>` : '';
    const mchCodeBadge = '';
    const mchCodeTag = mchCodeBadge ? `<span class="part-mch-code-tag">${_escRes(mchCodeBadge)}</span>` : '';

    card.innerHTML = `
      ${delBtn}
      <div class="part-thumb-box">
        ${batchTag}
        ${mchCodeTag}
        <img class="part-thumb-img" alt="" draggable="false" style="display:${cachedThumb ? 'block' : 'none'}" ${cachedThumb ? `src="${_escRes(cachedThumb)}"` : ''} />
        <div class="item-icon part-thumb-fallback" style="background:${safeColor}26; color:${safeColor}; display:${cachedThumb ? 'none' : 'flex'}">${iconSvg(partIconKey(tpl), 'ico ico-2d')}</div>
      </div>
      <div class="part-short-name">${_escRes(shortTitle)}</div>
    `;

    if (!cachedThumb) {
      const imgEl = card.querySelector('.part-thumb-img');
      const fbEl = card.querySelector('.part-thumb-fallback');
      studioThumbRenderer.requestThumbnail(tpl, imgEl, fbEl, scene3d.THREE, scene3d.modelCache);
    }

    card.addEventListener('pointerdown', (e) => {
      const delId = e.target.closest('[data-del-lib]')?.dataset.delLib;
      if (delId) {
        e.stopPropagation();
        if (confirm(`Xóa "${tpl.name}" khỏi thư viện parts/?`)) {
          deleteLibraryPart(store, delId).then(() => toast(`Đã xóa "${tpl.name}" khỏi thư viện`));
        }
        return;
      }
      onCardPointerDown(e, tpl);
    });
    box.appendChild(card);
  }
}

const trayEl = document.getElementById('tray');
let pinnedTray = localStorage.getItem('fc_pinned_tray') === '1';

function syncTrayModeUI() {
  const pinBtn = document.getElementById('btnTogglePinnedTray');
  if (pinBtn) pinBtn.classList.toggle('active', pinnedTray);
  if (pinnedTray) {
    trayEl.classList.remove('hidden', 'tray-context-mode');
    trayEl.style.left = '';
    trayEl.style.top = '';
    document.getElementById('btnCloseTrayContext')?.classList.add('hidden');
  } else if (!trayEl.classList.contains('tray-context-mode')) {
    trayEl.classList.add('hidden');
  }
  renderGroupFilterRow();
  syncBuildBarVisibility();
}

function openTrayContextAt(clientX, clientY) {
  if (pinnedTray) {
    trayEl.classList.remove('hidden', 'collapsed');
    trayCollapsed = false;
    scene3d?.requestRender?.();
    return;
  }
  trayCollapsed = false;
  const w = Math.min(600, window.innerWidth - 96);
  const h = Math.min(470, window.innerHeight - 96);
  const left = Math.max(76, Math.min(window.innerWidth - w - 16, clientX + 10));
  const top = Math.max(76, Math.min(window.innerHeight - h - 16, clientY - 24));
  // Định vị và gắn tray-context-mode TRƯỚC khi bỏ hidden để tránh nhảy bố cục 1 khung hình gây nháy compositor
  trayEl.classList.add('tray-context-mode');
  trayEl.style.left = `${Math.round(left)}px`;
  trayEl.style.top = `${Math.round(top)}px`;
  document.getElementById('btnCloseTrayContext')?.classList.remove('hidden');
  if (activeTab !== 'floor') renderGroupFilterRow();
  renderTray();
  trayEl.classList.remove('collapsed', 'hidden');
  scene3d?.requestRender?.();
}

function closeTrayContext() {
  if (pinnedTray) return;
  const wasVisible = !trayEl.classList.contains('hidden');
  // Ẩn trước khi gỡ tray-context-mode và tọa độ để tránh nhảy về đáy 1 khung hình
  trayEl.classList.add('hidden');
  trayEl.classList.remove('tray-context-mode');
  trayEl.style.left = '';
  trayEl.style.top = '';
  document.getElementById('btnCloseTrayContext')?.classList.add('hidden');
  if (wasVisible) scene3d?.requestRender?.();
}

function setTrayCollapsed(collapsed) {
  trayCollapsed = collapsed;
  trayEl.classList.toggle('collapsed', trayCollapsed);
  document.getElementById('btnToggleTray').innerHTML = trayCollapsed
    ? `${iconSvg('chevronUp', 'ico sm')} <span>${_escRes(t('expand'))}</span>`
    : `${iconSvg('chevronDown', 'ico sm')} <span>${_escRes(t('collapse'))}</span>`;
  renderGroupFilterRow();
}

document.getElementById('btnToggleTray').addEventListener('click', () => setTrayCollapsed(!trayCollapsed));
document.getElementById('btnCloseTrayContext')?.addEventListener('click', () => closeTrayContext());

document.getElementById('btnTrayImport').addEventListener('click', () => importer.openPicker());

document.getElementById('traySearch').addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderTray();
});

function onCardPointerDown(e, tpl) {
  if (!ready || e.button !== 0) return;
  e.preventDefault();
  if (tpl?.isChuteDrawTool) {
    closeTrayContext();
    startChutePathDraft(null, tpl.chuteStyle || 'outdoor_round');
    return;
  }
  const startX = e.clientX, startY = e.clientY;
  let dragging = false;

  const onMove = (ev) => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > DRAG_THRESHOLD_PX) {
      dragging = true;
      closeTrayContext();
      startPlacing(tpl, false);
      st.avatar = document.createElement('div');
      st.avatar.className = 'drag-avatar';
      st.avatar.style.background = `${tpl.color}`;
      st.avatar.innerHTML = iconSvg(partIconKey(tpl), 'ico ico-2d');
      document.body.appendChild(st.avatar);
    }
    if (!dragging) return;

    if (isOverCanvas(ev.clientX, ev.clientY)) {
      st.avatar.style.display = 'none';
      updateCandidate(ev.clientX, ev.clientY, tpl, new Set(), ev.altKey);
    } else {
      st.avatar.style.display = 'grid';
      st.avatar.style.left = `${ev.clientX}px`;
      st.avatar.style.top = `${ev.clientY}px`;
      if (st.ghost) { st.ghost.visible = false; scene3d.requestRender(); }
      st.candidate = null;
      hint('Kéo vào mặt bằng rồi thả ra');
    }
  };

  const onUp = (ev) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (!dragging) {
      closeTrayContext();
      if (st.mode === 'placing' && st.tpl?.tplId === tpl.tplId) { stopPlacing(); return; }
      startPlacing(tpl, true);
      hint('Di chuột vào mặt bằng rồi click để đặt • Esc để dừng');
      return;
    }
    if (isOverCanvas(ev.clientX, ev.clientY)) {
      updateCandidate(ev.clientX, ev.clientY, tpl, new Set(), ev.altKey);
      commitPlacement();
    }
    stopPlacing();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

// ==================== KÉO THẢ FILE CAD VÀO MÀN HÌNH ====================
const dropOverlay = document.getElementById('fileDropOverlay');
let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  if (store.isViewOnlyShareLocked()) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => {
  if (store.isViewOnlyShareLocked()) return;
  if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  if (!guardNotViewOnlyShare()) return;
  const file = e.dataTransfer.files[0];
  if (file && /\.fcad$/i.test(file.name)) {
    void openFcadFile(file);
    return;
  }
  if (file && /\.(factory\.)?json$/i.test(file.name)) {
    openProjectJsonFile(file);
    return;
  }
  importer.importFile(file);
});

// ==================== CHUỘT TRÊN KHUNG 3D ====================
let lastMidClickTime = 0;
let _last3DRouteClick = null;
let _last3DRouteDeletedAt = 0;
let _idleHoverRaf = null;
let _idleHoverEvt = null;

function beginStructResize(sh) {
  if (!sh) return false;
  clearTimeout(st.holdTimer);
  if (sh.kind === 'slab') {
    const slab = (store.factory.slabs || []).find(s => s.id === sh.id);
    if (!slab) return false;
    scene3d.controls.enabled = false;
    scene3d.setDeferRebuild?.(true);
    store.snapshot();
    st.mode = 'resizeStruct';
    st.structResize = {
      kind: 'slab',
      id: slab.id,
      handle: sh.handle,
      orig: {
        x: slab.x,
        y: slab.y,
        w: slab.w,
        d: slab.d,
        z: Number(slab.z) || 0,
        ...(Array.isArray(slab.polys) && slab.polys.length > 0
          ? {
              polys: slab.polys.map(pl => ({
                outer: (pl.outer || []).map(pt => [pt[0], pt[1]]),
                holes: (pl.holes || []).map(hr => hr.map(pt => [pt[0], pt[1]]))
              }))
            }
          : {})
      }
    };
    canvas.style.cursor = cursorForStructHandle(sh);
    return true;
  }
  if (sh.kind === 'marking') {
    const fm = (store.factory.floorMarkings || []).find(m => m.id === sh.id);
    if (!fm) return false;
    scene3d.controls.enabled = false;
    scene3d.setDeferRebuild?.(true);
    store.snapshot();
    st.mode = 'resizeStruct';
    st.structResize = { kind: 'marking', id: fm.id, handle: sh.handle, orig: { x: fm.x, y: fm.y, w: fm.w, d: fm.d } };
    canvas.style.cursor = cursorForStructHandle(sh);
    return true;
  }
  if (sh.kind === 'path' || sh.kind === 'path_mid') {
    const pathObj = (store.factory.paths || []).find(p => p.id === sh.id);
    if (!pathObj || !Array.isArray(pathObj.points)) return false;
    scene3d.controls.enabled = false;
    scene3d.setDeferRebuild?.(true);
    store.snapshot();
    let vIdx = sh.vertexIndex ?? 0;
    if (sh.kind === 'path_mid') {
      const a = pathObj.points[sh.segIndex];
      const b = pathObj.points[sh.segIndex + 1];
      if (a && b) {
        const mid = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
        pathObj.points.splice(sh.segIndex + 1, 0, mid);
        vIdx = sh.segIndex + 1;
        store.emit('geometry');
      }
    }
    st.mode = 'resizeStruct';
    st.structResize = { kind: 'path', id: pathObj.id, vertexIndex: vIdx };
    canvas.style.cursor = 'pointer';
    return true;
  }
  return false;
}

function resizeRectByHandle(orig, handle, gp, minSizeMm, stepMm, neighbors = [], altKey = false) {
  let x0 = orig.x, y0 = orig.y, x1 = orig.x + orig.w, y1 = orig.y + orig.d;
  let px = altKey ? Math.round(gp.x / 50) * 50 : snapToGrid(gp.x, stepMm);
  let py = altKey ? Math.round(gp.y / 50) * 50 : snapToGrid(gp.y, stepMm);
  const guides = [];
  const tol = 240;

  if (!altKey && neighbors.length) {
    if (handle.includes('w') || handle.includes('e')) {
      let bestX = null, bestDX = tol;
      for (const nb of neighbors) {
        for (const ex of [nb.x, nb.x + nb.w]) {
          const d = Math.abs(px - ex);
          if (d <= bestDX) { bestDX = d; bestX = { val: ex, nb }; }
        }
      }
      if (bestX) {
        px = bestX.val;
        guides.push({
          x1: px,
          y1: Math.min(y0, bestX.nb.y) - 300,
          x2: px,
          y2: Math.max(y1, bestX.nb.y + bestX.nb.d) + 300,
          kind: 'align'
        });
      }
    }
    if (handle.includes('n') || handle.includes('s')) {
      let bestY = null, bestDY = tol;
      for (const nb of neighbors) {
        for (const ey of [nb.y, nb.y + nb.d]) {
          const d = Math.abs(py - ey);
          if (d <= bestDY) { bestDY = d; bestY = { val: ey, nb }; }
        }
      }
      if (bestY) {
        py = bestY.val;
        guides.push({
          x1: Math.min(x0, bestY.nb.x) - 300,
          y1: py,
          x2: Math.max(x1, bestY.nb.x + bestY.nb.w) + 300,
          y2: py,
          kind: 'align'
        });
      }
    }
  }

  if (handle.includes('w')) x0 = Math.min(x1 - minSizeMm, px);
  if (handle.includes('e')) x1 = Math.max(x0 + minSizeMm, px);
  if (handle.includes('n')) y0 = Math.min(y1 - minSizeMm, py);
  if (handle.includes('s')) y1 = Math.max(y0 + minSizeMm, py);

  return {
    x: Math.round(x0),
    y: Math.round(y0),
    w: Math.round(x1 - x0),
    d: Math.round(y1 - y0),
    guides
  };
}

// Chặn vòng tròn tự cuộn mặc định của trình duyệt khi nhấn con lăn chuột giữa trên khung 3D
stage.addEventListener('mousedown', (e) => {
  if (e.button === 1 && e.target === canvas) e.preventDefault();
});
stage.addEventListener('auxclick', (e) => {
  if (e.button === 1 && e.target === canvas) e.preventDefault();
});

function _endMiddlePanState() {
  if (!st.middlePan) return;
  const prevCursor = st.middlePan.prevCursor || '';
  st.middlePan = null;
  if (canvas) canvas.style.cursor = prevCursor;
}
window.addEventListener('blur', _endMiddlePanState);
window.addEventListener('pointercancel', _endMiddlePanState);

stage.addEventListener('pointerdown', (e) => {
  if (!ready || e.target !== canvas) return;

  if (hasOpenHudDropdown()) {
    closeAllMenus();
    if (e.button === 0 && st.mode === 'idle' && !isBuildToolActive() && !store.floorPickerOpen && workspaceMode !== 'present') {
      closeTrayContext();
      hideAccPanel();
      return;
    }
  }

  // Nhấn giữ con lăn chuột giữa để di chuyển bản vẽ (Pan) ở mọi trạng thái — kể cả khi đang vẽ tường/lối đi/sàn!
  // Nhấp đúp đứng yên con lăn chuột giữa = Zoom toàn cảnh (Zoom Extents).
  if (e.button === 1) {
    e.preventDefault();
    const manualPan = !scene3d.controls?.enabled;
    st.middlePan = {
      sx: e.clientX,
      sy: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      moved: false,
      manualPan,
      prevCursor: canvas.style.cursor || ''
    };
    canvas.style.cursor = 'grabbing';
    return;
  }

  // Chế độ Trình chiếu (Read-Only): khóa hoàn toàn kéo sửa/chuột phải mở khay, chỉ cho xoay camera & click xem thông số!
  if (workspaceMode === 'present') {
    presState.userGrabbing = true;
    if (e.button === 0) {
      presState.clickStart = { x: e.clientX, y: e.clientY };
    }
    if (presState.camMode === 'walk' && (e.button === 0 || e.button === 2)) {
      presState.walkLookDrag = { lx: e.clientX, ly: e.clientY };
    }
    if (presState.camMode === 'tour') {
      presState.pausedAutoCamUntil = performance.now() + 2600;
    }
    bumpPresentationActivity();
    return;
  }

  // Chế độ Tách lớp & Chọn tầng 3D tương tác trực tiếp: cho phép xoay/zoom camera tự do & nhấp trực tiếp lên mặt sàn 3D để chọn tầng!
  if (store.floorPickerOpen) {
    if (e.button === 0) {
      floorPickerClickStart = { x: e.clientX, y: e.clientY };
    }
    return;
  }

  // Phiên chia sẻ Chỉ Xem (view_only) khi đang ở tab Mô phỏng: cho phép OrbitControls xoay/zoom 3D tự do, khóa chọn/kéo/mở khay
  if (store.isViewOnlyShareLocked()) {
    return;
  }

  // Ghi nhận điểm đầu của Chuột phải (nếu kéo >= 5px -> Orbit xoay 3D bình thường; nếu nhấp ngắn < 5px -> mở bảng)
  if (e.button === 2 && st.mode === 'idle' && st.mode !== 'drawVehPath' && st.mode !== 'drawChutePath' && !isBuildToolActive()) {
    st.rclick = { x: e.clientX, y: e.clientY, t: performance.now() };
  }

  if (e.button === 0 && st.mode === 'idle') {
    closeTrayContext();
    hideAccPanel();
  }

  // 00. Tương tác lớp phủ Nền Bản Vẽ 2D ('calibrateUnderlay' / 'moveUnderlay') và Đường gióng (phím L: ngang & đo cao Z)
  if (st.mode === 'drawGuideLine') {
    if (e.button === 2) {
      if (st.guideStart) {
        st.guideStart = null;
        st.guideHover = null;
        st.guideLenTyped = '';
        st.guideVertical = false;
        scene3d.setGuideDraftOverlay?.(null, 0);
        hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
      } else {
        exitGuideLineMode();
      }
      return;
    }
    if (e.button === 0) {
      scene3d.controls.enabled = false;
      const lvId = store.activeLevelId || 'lv-1';
      const lvElev = store.getLevelElevationMm(lvId);
      if (!st.guideStart) {
        const gp = groundPointAt(e.clientX, e.clientY);
        if (gp) {
          const anch = snapBuildPointToAnchors(gp, 50, e.altKey);
          const rawPt = { x: Math.round(anch.x), y: Math.round(anch.y), z: 0 };
          st.guideStart = rawPt;
          st.guideHover = rawPt;
          st.guideLenTyped = '';
          scene3d.setGuideDraftOverlay?.({ ax: rawPt.x, ay: rawPt.y, az: 0, vertical: Boolean(st.guideVertical || e.shiftKey) }, lvElev);
        }
      } else {
        const isVert = Boolean(st.guideVertical || e.shiftKey);
        if (isVert) {
          const vPt = resolveVerticalGuidePointAt(e.clientX, e.clientY, st.guideStart.x, st.guideStart.y, lvId, e.altKey);
          if (vPt) {
            commitGuideLineSegment(st.guideStart, vPt);
            st.guideStart = null;
            st.guideHover = null;
            st.guideLenTyped = '';
            scene3d.setGuideDraftOverlay?.(null, 0);
            hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
          }
        } else {
          const gp = groundPointAt(e.clientX, e.clientY);
          if (gp) {
            const anch = snapBuildPointToAnchors(gp, 50, e.altKey);
            const rawPt = { x: Math.round(anch.x), y: Math.round(anch.y), z: st.guideStart.z || 0 };
            const ptB = (e.altKey || anch.snapped) ? rawPt : { ...applyOrthoPoint(st.guideStart, rawPt), z: st.guideStart.z || 0 };
            commitGuideLineSegment(st.guideStart, ptB);
            st.guideStart = null;
            st.guideHover = null;
            st.guideLenTyped = '';
            scene3d.setGuideDraftOverlay?.(null, 0);
            hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
          }
        }
      }
      scene3d.controls.enabled = true;
      return;
    }
  }

  if (st.mode === 'calibrateUnderlay') {
    scene3d.controls.enabled = false;
    if (e.button === 2) {
      cancelUnderlayInteractiveMode();
      return;
    }
    if (e.button === 0) {
      const lvId = st.ulLevelId || store.activeLevelId;
      const lvElev = store.getLevelElevationMm(lvId);
      const gp = rectPointAtElev(e.clientX, e.clientY, lvElev) || groundPointAt(e.clientX, e.clientY);
      if (gp) {
        if (!Array.isArray(st.ulCalPts)) st.ulCalPts = [];
        if (st.ulCalPts.length === 0) {
          st.ulCalPts.push({ x: Math.round(gp.x), y: Math.round(gp.y) });
          scene3d.setUnderlayCalibrationOverlay?.(st.ulCalPts, lvElev);
          hint(t('ul_cal_step2'));
        } else {
          const ptA = st.ulCalPts[0];
          const ptB = { x: Math.round(gp.x), y: Math.round(gp.y) };
          scene3d.setUnderlayCalibrationOverlay?.([ptA, ptB], lvElev);
          st.mode = 'idle';
          st.ulCalPts = [];
          scene3d.controls.enabled = true;
          hint(null);
          finishUnderlayTwoPointCalibration(lvId, ptA, ptB);
        }
      }
      return;
    }
  }
  if (st.mode === 'moveUnderlay') {
    if (e.button === 2) {
      cancelUnderlayInteractiveMode();
      return;
    }
    if (e.button === 0) {
      const lvId = st.ulLevelId || store.activeLevelId;
      const entry = blueprintUnderlays.get(lvId);
      const lvElev = store.getLevelElevationMm(lvId);
      const gp = rectPointAtElev(e.clientX, e.clientY, lvElev) || groundPointAt(e.clientX, e.clientY);
      if (entry && !entry.locked && gp) {
        scene3d.controls.enabled = false;
        st.ulMoveDrag = {
          levelId: lvId,
          startX: gp.x,
          startY: gp.y,
          origX: Number(entry.x) || 0,
          origY: Number(entry.y) || 0
        };
      }
      return;
    }
  }

  // 0a. Đang vẽ tuyến ống trượt rác ngoài trời theo nét 3D ('drawChutePath')
  if (st.mode === 'drawChutePath') {
    scene3d.controls.enabled = false;
    if (e.button === 2) {
      finishChutePathDraft(st.chuteDrawPts.length >= 2);
      return;
    }
    if (e.button === 0) {
      const gp = rectPointAtElev(e.clientX, e.clientY, st.chuteDrawBaseElevMm) || groundPointAt(e.clientX, e.clientY);
      if (gp) {
        const sp = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
        const last = st.chuteDrawPts[st.chuteDrawPts.length - 1];
        const nextPt = (!last || e.altKey) ? sp : applyOrthoPoint(last, sp);
        if (!last || Math.hypot(nextPt.x - last.x, nextPt.y - last.y) >= 200) {
          st.chuteDrawPts.push(nextPt);
          updateChutePathPreview(null);
        }
      }
      return;
    }
  }

  // 0. Đang vẽ đường dẫn hướng cho Xe nâng / AGV ('drawVehPath')
  if (st.mode === 'drawVehPath') {
    scene3d.controls.enabled = false;
    if (e.button === 2) {
      finishVehRouteDraft(true);
      return;
    }
    if (e.button === 0) {
      const gp = groundPointAt(e.clientX, e.clientY);
      if (gp) {
        const sp = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
        const last = st.vehRoutePts[st.vehRoutePts.length - 1];
        const nextPt = (!last || e.altKey) ? sp : applyOrthoPoint(last, sp);
        st.vehRoutePts.push(nextPt);
        const veh = store.factory.parts.find(x => x.id === st.vehRouteId);
        scene3d.setRouteDraftOverlay(st.vehRoutePts, store.getLevelElevationMm(veh?.levelId || store.activeLevelId));
        hint(`Đã chọn ${st.vehRoutePts.length} điểm dẫn hướng • Click tiếp hoặc Chuột phải / Enter để lưu`);
      }
      return;
    }
  }

  // 1. Đang ở chế độ Quét khung Zoom (Phím Z)
  if (st.mode === 'zoomWin' && e.button === 0) {
    scene3d.controls.enabled = false;
    st.zoomStart = { sx: e.clientX, sy: e.clientY };
    zoomMarquee.style.left = `${e.clientX}px`;
    zoomMarquee.style.top = `${e.clientY}px`;
    zoomMarquee.style.width = '0px';
    zoomMarquee.style.height = '0px';
    zoomMarquee.classList.remove('hidden');
    return;
  }

  // 2. Đang bật công cụ Xây Mặt Bằng & Vạch Kẻ Sàn 5S ('slab' | 'room' | 'wall' | 'aisle_5s' | 'zone_5s' | 'edit_slab')
  if (isBuildToolActive()) {
    if (e.button === 2) {
      if ((buildTool === 'wall' || buildTool === 'aisle_5s') && st.wallPts.length) {
        scene3d.controls.enabled = false;
        finishWallDraft();
      }
      return;
    }
    if (e.button !== 0) return;

    // Khi đang ở trong bất kỳ chế độ Cài đặt Mặt bằng / Vạch nào, ưu tiên cho phép nắm 8 điểm góc Excel để kéo mở rộng ngay!
    const shActive = structHandleAtPointer(e.clientX, e.clientY);
    if (shActive && beginStructResize(shActive)) return;

    if (buildTool === 'edit_slab') {
      const gp0 = groundPointAt(e.clientX, e.clientY);
      const fm = markingAtPointer(e.clientX, e.clientY);
      if (fm) {
        store.selectedIds.clear();
        store.selectedMarkingId = fm.id;
        store.selectedPathId = null;
        store.selectedSlabId = null;
        syncBuildBarTo5s(fm, null);
        store.emit('selection');
        if (gp0) {
          scene3d.controls.enabled = false;
          st.mode = 'pressStruct';
          st.structDrag = { kind: 'marking', id: fm.id, sx: e.clientX, sy: e.clientY, gpStart: gp0, origX: fm.x, origY: fm.y, moved: false };
        }
        return;
      }
      const aisle = aisleAtPointer(e.clientX, e.clientY);
      const wall = !aisle ? wallAtPointer(e.clientX, e.clientY) : null;
      const hitPath = aisle || wall;
      if (hitPath) {
        store.selectedIds.clear();
        store.selectedPathId = hitPath.id;
        store.selectedMarkingId = null;
        store.selectedSlabId = null;
        syncBuildBarTo5s(null, hitPath);
        store.emit('selection');
        if (gp0) {
          scene3d.controls.enabled = false;
          st.mode = 'pressStruct';
          st.structDrag = {
            kind: 'path',
            id: hitPath.id,
            sx: e.clientX,
            sy: e.clientY,
            gpStart: gp0,
            origPts: (hitPath.points || []).map(pt => ({ x: pt.x, y: pt.y })),
            moved: false
          };
        }
        return;
      }
      const slab = slabAtPointer(e.clientX, e.clientY);
      if (slab) {
        store.selectedIds.clear();
        store.selectedSlabId = slab.id;
        store.selectedMarkingId = null;
        store.selectedPathId = null;
        syncBuildBarToSlab(slab);
        store.emit('selection');
        const slabZ = Number(slab.z) || 0;
        const gpSlab = slabZ > 0 ? rectPointAtElev(e.clientX, e.clientY, slabZ) : gp0;
        if (gpSlab) {
          scene3d.controls.enabled = false;
          st.mode = 'pressStruct';
          st.structDrag = { kind: 'slab', id: slab.id, z: slabZ, sx: e.clientX, sy: e.clientY, gpStart: gpSlab, origX: slab.x, origY: slab.y, moved: false };
        }
      } else {
        // Bấm ra vùng trống bên ngoài Sàn/Vạch/Tường -> thoát chế độ sửa mặt bằng gọn gàng!
        setBuildTool(null);
      }
      return;
    }

    const detectedElevZ = (buildTool === 'slab')
      ? detectLandingElevAtPoint(e.clientX, e.clientY, store.activeLevelId || 'lv-1', e.altKey)
      : 0;
    const gp = (buildTool === 'slab' && detectedElevZ > 0)
      ? rectPointAtElev(e.clientX, e.clientY, detectedElevZ)
      : groundPointAt(e.clientX, e.clientY);
    if (!gp) return;
    const snapStep = (buildTool === 'aisle_5s' || buildTool === 'zone_5s') ? 250 : 500;
    const useStructAnchor = (buildTool === 'slab' || buildTool === 'room' || buildTool === 'wall') && detectedElevZ === 0;
    const anch = useStructAnchor ? snapBuildPointToAnchors(gp, snapStep, e.altKey) : null;
    const sp = anch ? { x: anch.x, y: anch.y } : { x: snapToGrid(gp.x, snapStep), y: snapToGrid(gp.y, snapStep) };

    if (buildTool === 'slab' || buildTool === 'room' || buildTool === 'zone_5s') {
      scene3d.controls.enabled = false;
      st.mode = 'drawRect';
      st.rectElevZ = detectedElevZ;
      st.rectStart = sp;
      updateRectPreview3D(sp, sp, e.altKey);
      return;
    }

    if (buildTool === 'wall' || buildTool === 'aisle_5s') {
      scene3d.controls.enabled = false;
      st.mode = 'drawWall';
      const kind = buildTool === 'aisle_5s' ? 'aisle_5s' : 'wall';
      if (kind === 'wall') {
        const last = st.wallPts.length ? st.wallPts[st.wallPts.length - 1] : null;
        const wSnap = resolveWallSnapAt(gp, last, e.altKey, null, st.wallPts);
        const nextPt = { x: wSnap.x, y: wSnap.y };
        if (!st.wallPts.length) {
          st.wallPts = [nextPt];
        } else {
          if (Math.hypot(nextPt.x - last.x, nextPt.y - last.y) >= 25) {
            st.wallPts.push(nextPt);
          }
          if (wSnap.closedLoop && st.wallPts.length >= 4) {
            finishWallDraft();
            st.mode = 'idle';
            scene3d.controls.enabled = true;
            return;
          }
        }
      } else {
        if (!st.wallPts.length) {
          st.wallPts = [e.altKey ? sp : snapPathEndpointToExisting(sp, kind, null, 260)];
        } else {
          const last = st.wallPts[st.wallPts.length - 1];
          const ortho = e.altKey ? sp : applyOrthoPoint(last, sp);
          st.wallPts.push(e.altKey ? ortho : snapPathEndpointToExisting(ortho, kind, null, 260));
        }
      }
      st.wallLengthTyped = '';
      return;
    }
  }

  // 3. Đang đặt đồ liên tục ('placing')
  if (st.mode === 'placing') {
    scene3d.controls.enabled = false;
    if (e.button === 2) { stopPlacing(); return; }
    if (e.button === 0) {
      updateCandidate(e.clientX, e.clientY, st.tpl, new Set(), e.altKey);
      commitPlacement();
      setTimeout(() => {
        if (st.mode === 'placing' && st.tpl) {
          buildGhost(st.tpl);
          updateCandidate(e.clientX, e.clientY, st.tpl, new Set(), e.altKey);
        }
      }, 0);
    }
    return;
  }

  // 4. Chọn / Kéo dời / Chạm-Giữ chọn nhiều đối tượng ('furnish' & 'sim')
  // LƯU Ý: Ngoài chế độ Cài đặt Sửa Sàn / Vạch (buildTool === null), KHÓA hoàn toàn Sàn & Vạch 5S để kéo thả thiết bị không bị dính nhầm!
  if (st.mode === 'idle' && e.button === 0) {
    clearTimeout(st.holdTimer);
    // Ưu tiên 0: Kéo nút điều khiển 3D màu xanh ngọc trên tuyến ống trượt rác vẽ nét (chutePath)
    const chuteNodeHit = scene3d.pickChuteNodeAt?.(e.clientX, e.clientY);
    if (chuteNodeHit) {
      const hostChute = store.factory.parts.find(p => p.id === chuteNodeHit.partId);
      if (hostChute && Array.isArray(hostChute.chutePath) && hostChute.chutePath[chuteNodeHit.nodeIdx]) {
        scene3d.controls.enabled = false;
        st.mode = 'dragChuteNode';
        st.chuteNodeDrag = {
          pointerId: e.pointerId, source: hostChute.chutePath, frame: 0, pending: null,
          partId: hostChute.id,
          nodeIdx: chuteNodeHit.nodeIdx,
          origDz: Number(hostChute.chutePath[chuteNodeHit.nodeIdx].dz) || 1000
        };
        hideSelToolbar();
        hint(`↔ Đang kéo nút P${chuteNodeHit.nodeIdx + 1} của tuyến ống 3D (Giữ Alt: di chuyển tự do)`);
        return;
      }
    }
    // Ưu tiên 1: Kéo tay nắm 2 đầu băng tải thẳng để co giãn trực tiếp + HÍT TỪ TÍNH vào mép băng tải / lò hàn / máy!
    const convEndHit = scene3d.pickConvEndHandleAt?.(e.clientX, e.clientY);
    if (convEndHit) {
      const hostConv = store.factory.parts.find(p => p.id === convEndHit.partId);
      if (hostConv) {
        scene3d.controls.enabled = false;
        scene3d.setDeferRebuild?.(true);
        store.snapshot();
        st.mode = 'dragConvEnd';
        st.convEndDrag = {
          partId: hostConv.id,
          endSign: convEndHit.endSign,
          orig: {
            x: hostConv.x,
            y: hostConv.y,
            l: hostConv.l || 1000,
            w: hostConv.w || 600,
            z: hostConv.z || 0,
            h: hostConv.h || 800,
            hEnd: hostConv.hEnd,
            rotDeg: hostConv.rotDeg || 0,
            levelId: hostConv.levelId || 'lv-1',
            assetId: hostConv.assetId,
            moduleId: hostConv.moduleId,
            shape: hostConv.shape,
            deckPos: hostConv.deckPos,
            upperDeck: hostConv.upperDeck,
            traits: hostConv.traits
          }
        };
        hideSelToolbar();
        hint(`↔ Đang kéo đầu băng tải "${hostConv.name}" — tự hít mép băng tải / lò hàn / máy gần đó (Giữ Alt: kéo tự do)`);
        return;
      }
    }
    // Ưu tiên 2: Kéo trượt trực tiếp Cảm biến / Nút ấn START / Phụ kiện gắn chuyền (Máy vít, Hộp ESD, Khay, Quạt Ion) dọc theo băng tải trong 3D!
    const railHit = scene3d.pickRailDeviceAt?.(e.clientX, e.clientY);
    if (railHit) {
      const hostConv = store.factory.parts.find(p => p.id === railHit.partId);
      if (hostConv) {
        scene3d.controls.enabled = false;
        scene3d.setDeferRebuild?.(true);
        store.snapshot();
        st.hoverRailActive = false;
        st.mode = 'dragRailDevice';
        const isRetHost = hostConv.assetId === 'CNV_JIG_RETURN_01' || Boolean(hostConv.traits?.is_return_conveyor);
        const curAcc = normalizeAccessories(hostConv.accessories, isRetHost);
        const curEntry = railHit.isMountedAcc
          ? (curAcc.mountedItems || []).find(m => m.id === railHit.deviceId)
          : (curAcc.railDevices || []).find(d => d.id === railHit.deviceId);
        const curFrac = Number(curEntry?.posFrac ?? 0.5);
        const elevOffM = Number(railHit.elevOffsetM) || 0.05;
        let fracOffset = 0;
        const gp0 = groundPointAt(e.clientX, e.clientY);
        if (gp0) {
          const visElev = store.getLevelElevationMm(hostConv.levelId || store.activeLevelId);
          const hostSlope0 = getConveyorSlopeMetrics(hostConv);
          const initSurfaceHMm = hostSlope0.isSloped
            ? Math.round(hostSlope0.heightAtFracM(curFrac) * 1000)
            : (hostConv.h || 800);
          const dragElevMm = visElev + (hostConv.z || 0) + initSurfaceHMm + Math.round(elevOffM * 1000);
          const ep0 = scene3d.raycaster?.ray ? intersectRayAtElevMm(scene3d.raycaster.ray, dragElevMm) : null;
          const loc0 = worldToPartLocal2D(hostConv, (ep0 || gp0).x, (ep0 || gp0).y);
          const spanMm0 = Math.max(200, (hostConv.l || 1000) - 120);
          const ptrFrac0 = (loc0.lx + spanMm0 * 0.5) / spanMm0;
          if (Math.abs(curFrac - ptrFrac0) <= 0.16) fracOffset = curFrac - ptrFrac0;
        }
        const devLabel = railHit.isMountedAcc
          ? (MOUNTED_ACC_BY_ID[railHit.kind]?.shortName || 'Phụ kiện')
          : (RAIL_DEVICE_BY_ID[railHit.kind]?.shortName || 'Cảm biến');
        const initPosM = ((curFrac * (hostConv.l || 1000)) * 0.001).toFixed(2);
        const initPct = Math.round(curFrac * 100);
        st.railDrag = {
          partId: railHit.partId,
          deviceId: railHit.deviceId,
          kind: railHit.kind,
          isMountedAcc: Boolean(railHit.isMountedAcc),
          sided: railHit.sided !== false,
          elevOffsetM: elevOffM,
          fracOffset,
          lastFrac: curFrac,
          label: devLabel,
          lastPosM: initPosM,
          lastPct: initPct
        };
        scene3d.setHoveredRailDevice?.(railHit);
        hint(`↔ "${devLabel}" · vị trí ${initPosM}m (${initPct}%) — kéo dọc theo băng tải "${hostConv.name}"`);
        return;
      }
    }

    // Ưu tiên 3: Nhấn đúp (2 lần click liên tiếp) trực tiếp lên đường lộ trình vẽ tay 3D (Tuyến xe / Dây OP / Dây Đoàn người) để xóa!
    const routeHit = !isBuildToolActive() ? scene3d.pickRouteAt?.(e.clientX, e.clientY) : null;
    if (routeHit) {
      const nowRt = performance.now();
      const rtKey = `${routeHit.kind}:${routeHit.partId}`;
      if (
        _last3DRouteClick &&
        _last3DRouteClick.key === rtKey &&
        (nowRt - _last3DRouteClick.time) <= 460 &&
        Math.hypot(e.clientX - _last3DRouteClick.x, e.clientY - _last3DRouteClick.y) <= 18
      ) {
        _last3DRouteClick = null;
        _last3DRouteDeletedAt = nowRt;
        st.press = null;
        delete3DRouteHit(routeHit);
        return;
      }
      _last3DRouteClick = { key: rtKey, time: nowRt, x: e.clientX, y: e.clientY };
    } else {
      _last3DRouteClick = null;
    }

    const hitInfo = partHitAtPointer(e.clientX, e.clientY);
    const part = hitInfo?.part || null;
    const clickVisLv = hitInfo?.visualLevelId || part?.levelId || 'lv-1';
    const isMultiMod = Boolean(e.shiftKey || e.ctrlKey || e.metaKey);
    if (part) {
      lastPickAnchor = { x: e.clientX, y: e.clientY };
      scene3d.controls.enabled = false;
      st.mode = 'pressPart';
      st.press = { x: e.clientX, y: e.clientY, partId: part.id, visualLevelId: clickVisLv, multiClick: isMultiMod };
      if (isMultiMod) {
        const nextSet = new Set(store.selectedIds);
        if (nextSet.size > 0) {
          const curFirst = store.getSelectedParts()[0];
          if (curFirst && (curFirst.levelId || 'lv-1') !== (part.levelId || 'lv-1')) {
            nextSet.clear();
          }
        }
        if (nextSet.has(part.id)) nextSet.delete(part.id);
        else nextSet.add(part.id);
        store.selectedIds = nextSet;
        store.emit('selection');
      } else {
        if (
          workspaceMode !== 'present' &&
          store.spatialScopeMode !== 'workshop' &&
          clickVisLv &&
          store.activeLevelId !== clickVisLv &&
          store.getLevelDisplayMode(clickVisLv) === 'full'
        ) {
          store.activeLevelId = clickVisLv;
          syncGroundPlaneToActiveLevel();
          renderLevelsBar();
        }
        if (!store.selectedIds.has(part.id)) {
          store.selectedIds = new Set([part.id]);
          store.emit('selection');
        }
        st.holdTimer = setTimeout(() => {
          if (st.mode === 'pressPart') {
            showHoldRipple(e.clientX, e.clientY);
            toast('Chế độ chọn cụm: Giữ Shift + Click từng đối tượng hoặc kéo khung chọn');
          }
        }, 380);
      }
    } else if (e.shiftKey) {
      scene3d.controls.enabled = false;
      st.mode = 'marqueeSelect';
      st.marqueeStart = { sx: e.clientX, sy: e.clientY };
      updateSelMarqueeBox(e.clientX, e.clientY);
    } else {
      st.press = { x: e.clientX, y: e.clientY, partId: null, onRoute: Boolean(routeHit) };
      if (!routeHit) {
        st.holdTimer = setTimeout(() => {
          if (st.mode === 'idle' && st.press && !st.press.partId) {
            showHoldRipple(st.press.x, st.press.y);
            scene3d.controls.enabled = false;
            st.mode = 'marqueeSelect';
            st.marqueeStart = { sx: st.press.x, sy: st.press.y };
            updateSelMarqueeBox(st.press.x, st.press.y);
            hint('Kéo khung để chọn nhiều thiết bị cùng lúc');
          }
        }, 350);
      }
    }
  }
}, true);

const selMarquee = document.getElementById('selMarquee');
const holdRipple = document.getElementById('holdRipple');

function showHoldRipple(x, y) {
  if (!holdRipple) return;
  holdRipple.style.left = `${x}px`;
  holdRipple.style.top = `${y}px`;
  holdRipple.classList.remove('hidden');
  setTimeout(() => holdRipple.classList.add('hidden'), 380);
}

function updateSelMarqueeBox(curX, curY) {
  if (!selMarquee || !st.marqueeStart) return;
  const x = Math.min(st.marqueeStart.sx, curX);
  const y = Math.min(st.marqueeStart.sy, curY);
  const w = Math.abs(curX - st.marqueeStart.sx);
  const h = Math.abs(curY - st.marqueeStart.sy);
  selMarquee.style.left = `${x}px`;
  selMarquee.style.top = `${y}px`;
  selMarquee.style.width = `${w}px`;
  selMarquee.style.height = `${h}px`;
  selMarquee.classList.remove('hidden');
}

function commitMarqueeSelection(sx1, sy1, sx2, sy2, additive = false) {
  const minX = Math.min(sx1, sx2);
  const maxX = Math.max(sx1, sx2);
  const minY = Math.min(sy1, sy2);
  const maxY = Math.max(sy1, sy2);
  const rect = canvas.getBoundingClientRect();

  // Khóa khung kéo chọn trong đúng 1 tầng khả dụng & loại trừ vật thể bị sàn bê tông tầng trên che khuất (tránh chọn xuyên tầng!)
  let targetLvId = store.activeLevelId || 'lv-1';
  if (additive && store.selectedIds.size > 0) {
    const firstSel = store.getSelectedParts()[0];
    if (firstSel) targetLvId = firstSel.levelId || targetLvId;
  } else if (store.getLevelDisplayMode(targetLvId) !== 'full' || !store.isLevelInteractive(targetLvId)) {
    const fullLvs = (store.factory?.levels || [])
      .filter(l => store.getLevelDisplayMode(l.id) === 'full' && store.isLevelInteractive(l.id))
      .sort((a, b) => (Number(b.elevation) || 0) - (Number(a.elevation) || 0));
    if (fullLvs.length) targetLvId = fullLvs[0].id;
  }

  const nextSet = additive
    ? new Set([...store.selectedIds].filter(id => {
        const sp = store.getPart ? store.getPart(id) : store.factory.parts.find(x => x.id === id);
        return sp && (sp.levelId || 'lv-1') === targetLvId;
      }))
    : new Set();

  for (const p of store.factory.parts || []) {
    if (p.lineId === 'line-struct') continue;
    if ((p.levelId || 'lv-1') !== targetLvId) continue;
    if (store.getPartDisplayState(p) !== 'full' || !store.isPartInteractive(p)) continue;
    const lv = store.getLevelElevationMm(p.levelId || 'lv-1');
    const worldPt = new THREE.Vector3(p.x * MM, (lv + (p.z || 0) + p.h * 0.5) * MM, p.y * MM);
    if (scene3d.isWorldPointOccludedByOpaqueSlab?.(worldPt, targetLvId)) continue;
    const v = worldPt.clone().project(scene3d.camera);
    if (v.z > 1) continue;
    const px = rect.left + (v.x * 0.5 + 0.5) * rect.width;
    const py = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
      nextSet.add(p.id);
    }
  }
  store.selectedIds = nextSet;
  store.emit('selection');
  if (nextSet.size > 1) toast(`Đã chọn ${nextSet.size} thiết bị`);
}

// Keep transient movement out of history, autosave and simulation.
function previewChuteMove(nd, e) {
  const hostChute = store.getPart(nd.partId);
  if (!hostChute || hostChute.chutePath !== nd.source || !hostChute.chutePath[nd.nodeIdx]) return;
  const baseElevMm = store.getLevelElevationMm(hostChute.levelId || 'lv-1');
  const gp = rectPointAtElev(e.clientX, e.clientY, baseElevMm + nd.origDz) || groundPointAt(e.clientX, e.clientY);
  if (!gp) return;
  const loc = worldToPartLocal2D(hostChute, gp.x, gp.y);
  const nextDx = e.altKey ? Math.round(loc.lx) : snapToGrid(loc.lx, 100);
  const nextDy = e.altKey ? Math.round(loc.lz) : snapToGrid(loc.lz, 100);
  const current = (nd.path || nd.source)[nd.nodeIdx];
  if (current.dx === nextDx && current.dy === nextDy) return;
  const nextPath = hostChute.chutePath.map((pt, idx) => (idx === nd.nodeIdx ? { ...pt, dx: nextDx, dy: nextDy } : { ...pt }));
  nd.path = nextPath;
  const world = nextPath.map(pt => ({
    ...partLocalToWorld2D(hostChute, pt.dx, pt.dy), z: pt.dz
  }));
  scene3d.setChuteDraftOverlay(world, {
    baseElevMm, style: hostChute.chuteStyle, diameterMm: hostChute.chuteDiameterMm
  });
  if (scene3d._perf) scene3d._perf.previews++;
  const info = analyzeChutePath(nextPath, {
    style: hostChute.chuteStyle || 'outdoor_round',
    diameterMm: hostChute.chuteDiameterMm || 600,
    autoSupports: hostChute.autoSupports !== false
  });
  const stTxt = info.overallStatus === 'bad' ? t('chute_slope_bad') : (info.overallStatus === 'warn' ? t('chute_slope_warn') : t('chute_slope_ok'));
  hint(`↔ P${nd.nodeIdx + 1} · ${info.totalLengthM.toFixed(1)}m · min ${Math.round(info.minSlopeDeg)}° (${stTxt})`);
}

function cancelChuteMove(e) {
  const nd = st.chuteNodeDrag;
  if (!nd || (e?.pointerId != null && e.pointerId !== nd.pointerId)) return;
  if (nd.frame) cancelAnimationFrame(nd.frame);
  st.chuteNodeDrag = null;
  if (st.mode === 'dragChuteNode') st.mode = 'idle';
  scene3d.setChuteDraftOverlay([]);
  scene3d.controls.enabled = true;
  hint(null);
}
window.addEventListener('pointercancel', cancelChuteMove);
window.addEventListener('blur', cancelChuteMove);

window.addEventListener('pointermove', (e) => {
  if (!ready) return;

  if (st.middlePan) {
    const mp = st.middlePan;
    const dx = e.clientX - mp.lx;
    const dy = e.clientY - mp.ly;
    if (Math.hypot(e.clientX - mp.sx, e.clientY - mp.sy) >= 4) mp.moved = true;
    mp.lx = e.clientX;
    mp.ly = e.clientY;
    if (mp.manualPan) {
      scene3d.panByScreenDelta?.(dx, dy);
      return;
    }
    return;
  }

  if (store.floorPickerOpen) {
    if (e.target === canvas && !e.buttons) {
      const fpHit = scene3d.floorPickerAtPointer?.(e.clientX, e.clientY);
      scene3d.setFloorPickerHover?.(fpHit);
      canvas.style.cursor = fpHit ? 'pointer' : 'grab';
      updateFloorStackCallout(fpHit, e.clientX, e.clientY);
    } else if (e.buttons) {
      hideFloorStackCallout();
    }
    return;
  }

  if (st.mode === 'drawGuideLine') {
    const lvId = store.activeLevelId || 'lv-1';
    const lvElev = store.getLevelElevationMm(lvId);
    if (st.guideStart) {
      const isVert = Boolean(st.guideVertical || e.shiftKey);
      if (isVert) {
        const vPt = resolveVerticalGuidePointAt(e.clientX, e.clientY, st.guideStart.x, st.guideStart.y, lvId, e.altKey);
        if (vPt) {
          st.guideHover = vPt;
          scene3d.setGuideDraftOverlay?.({
            ax: st.guideStart.x,
            ay: st.guideStart.y,
            az: st.guideStart.z || 0,
            bx: vPt.x,
            by: vPt.y,
            bz: vPt.z,
            vertical: true
          }, lvElev);
          const dzMm = Math.round(Math.abs(vPt.z - (st.guideStart.z || 0)));
          const snapTag = vPt.snapLabel ? ` [${vPt.snapLabel}]` : '';
          const typedTxt = st.guideLenTyped ? ` · Nhập: ${st.guideLenTyped} m → Enter` : '';
          hint(`📏 ↕ ${(dzMm / 1000).toFixed(2)} m (${dzMm} mm)${snapTag}${typedTxt}`);
        }
        return;
      }
      const gp = groundPointAt(e.clientX, e.clientY);
      if (gp) {
        const anch = snapBuildPointToAnchors(gp, 50, e.altKey);
        const rawPt = { x: Math.round(anch.x), y: Math.round(anch.y), z: st.guideStart.z || 0 };
        const ptB = (e.altKey || anch.snapped) ? rawPt : { ...applyOrthoPoint(st.guideStart, rawPt), z: st.guideStart.z || 0 };
        st.guideHover = ptB;
        scene3d.setGuideDraftOverlay?.({
          ax: st.guideStart.x,
          ay: st.guideStart.y,
          az: st.guideStart.z || 0,
          bx: ptB.x,
          by: ptB.y,
          bz: ptB.z || 0,
          vertical: false
        }, lvElev);
        const dx = ptB.x - st.guideStart.x;
        const dy = ptB.y - st.guideStart.y;
        const lenMm = Math.round(Math.hypot(dx, dy));
        const angDeg = Math.round(Math.abs(Math.atan2(dy, dx) * 180 / Math.PI));
        const typedTxt = st.guideLenTyped ? ` · Nhập: ${st.guideLenTyped} m → Enter` : '';
        hint(`📏 ${(lenMm / 1000).toFixed(2)} m (${lenMm} mm) · ${angDeg}° · Z/Shift: ↕${typedTxt}`);
      }
    }
    return;
  }

  if (st.mode === 'calibrateUnderlay') {
    if (Array.isArray(st.ulCalPts) && st.ulCalPts.length === 1) {
      const lvId = st.ulLevelId || store.activeLevelId;
      const lvElev = store.getLevelElevationMm(lvId);
      const gp = rectPointAtElev(e.clientX, e.clientY, lvElev) || groundPointAt(e.clientX, e.clientY);
      if (gp) {
        scene3d.setUnderlayCalibrationOverlay?.([st.ulCalPts[0], { x: Math.round(gp.x), y: Math.round(gp.y) }], lvElev);
      }
    }
    return;
  }

  if (st.mode === 'moveUnderlay' && st.ulMoveDrag) {
    const md = st.ulMoveDrag;
    const entry = blueprintUnderlays.get(md.levelId);
    const lvElev = store.getLevelElevationMm(md.levelId);
    const gp = rectPointAtElev(e.clientX, e.clientY, lvElev) || groundPointAt(e.clientX, e.clientY);
    if (entry && gp) {
      entry.x = Math.round(md.origX + (gp.x - md.startX));
      entry.y = Math.round(md.origY + (gp.y - md.startY));
      scene3d.updateBlueprintUnderlayTransform?.(md.levelId, entry.x, entry.y, entry.rotDeg || 0);
    }
    return;
  }

  if (st.mode === 'drawChutePath') {
    const gp = rectPointAtElev(e.clientX, e.clientY, st.chuteDrawBaseElevMm) || groundPointAt(e.clientX, e.clientY);
    if (gp) {
      const sp = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
      const last = st.chuteDrawPts[st.chuteDrawPts.length - 1];
      const nextPt = (!last || e.altKey) ? sp : applyOrthoPoint(last, sp);
      updateChutePathPreview(nextPt);
    }
    return;
  }

  if (st.mode === 'dragChuteNode' && st.chuteNodeDrag) {
    const nd = st.chuteNodeDrag;
    if (e.pointerId !== nd.pointerId) return;
    nd.pending = e;
    if (!nd.frame) nd.frame = requestAnimationFrame(() => {
      nd.frame = 0;
      if (st.chuteNodeDrag !== nd) return;
      if (st.mode !== 'dragChuteNode') { cancelChuteMove(); return; }
      previewChuteMove(nd, nd.pending);
      nd.pending = null;
    });
    return;
  }

  if (st.mode === 'drawVehPath') {
    const gp = groundPointAt(e.clientX, e.clientY);
    if (gp && st.vehRoutePts.length) {
      const sp = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
      const last = st.vehRoutePts[st.vehRoutePts.length - 1];
      const nextPt = e.altKey ? sp : applyOrthoPoint(last, sp);
      const veh = store.factory.parts.find(x => x.id === st.vehRouteId);
      scene3d.setRouteDraftOverlay([...st.vehRoutePts, nextPt], store.getLevelElevationMm(veh?.levelId || store.activeLevelId));
    }
    return;
  }

  if (st.mode === 'drawVehPath') {
    return;
  }

  if (st.mode === 'zoomWin' && st.zoomStart) {
    const x = Math.min(st.zoomStart.sx, e.clientX);
    const y = Math.min(st.zoomStart.sy, e.clientY);
    const w = Math.abs(e.clientX - st.zoomStart.sx);
    const h = Math.abs(e.clientY - st.zoomStart.sy);
    zoomMarquee.style.left = `${x}px`;
    zoomMarquee.style.top = `${y}px`;
    zoomMarquee.style.width = `${w}px`;
    zoomMarquee.style.height = `${h}px`;
    return;
  }

  if (st.mode === 'drawRect' && st.rectStart) {
    const elevOff = (buildTool === 'slab' ? (Number(st.rectElevZ) || 0) : 0);
    const gp = elevOff > 0 ? rectPointAtElev(e.clientX, e.clientY, elevOff) : groundPointAt(e.clientX, e.clientY);
    if (gp) {
      const snapStep = buildTool === 'zone_5s' ? 250 : 500;
      const useAnch = (buildTool === 'slab' || buildTool === 'room') && elevOff === 0;
      const anch = useAnch ? snapBuildPointToAnchors(gp, snapStep, e.altKey) : null;
      const p2 = anch ? { x: anch.x, y: anch.y } : { x: snapToGrid(gp.x, snapStep), y: snapToGrid(gp.y, snapStep) };
      updateRectPreview3D(st.rectStart, p2, e.altKey);
      if (anch?.fromLower) {
        hint(`🧲 ${t('snap_lower_wall_anchor')}`);
      }
    }
    return;
  }

  if (st.mode === 'dragConvEnd' && st.convEndDrag) {
    const cd = st.convEndDrag;
    const hostConv = store.factory.parts.find(p => p.id === cd.partId);
    if (!hostConv) return;
    const visElev = store.getLevelElevationMm(cd.orig.levelId || 'lv-1');
    const origSlope = getConveyorSlopeMetrics(cd.orig);
    const dragEndHMm = origSlope.isSloped
      ? (cd.endSign > 0 ? origSlope.hEndMm : origSlope.hStartMm)
      : (cd.orig.h || 800);
    const gp = groundPointAt(e.clientX, e.clientY);
    const liveRay = scene3d.raycaster?.ray || null;
    const elevHit = intersectRayAtElevMm(liveRay, visElev + (cd.orig.z || 0) + dragEndHMm);
    const pt = elevHit || gp;
    if (!pt) return;

    const rad = degToRad(cd.orig.rotDeg || 0);
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const origHalfL = (cd.orig.l || 1000) * 0.5;
    const fixedEndU = -cd.endSign * origHalfL; // Đầu đối diện giữ cố định!

    let newEndU = (pt.x - cd.orig.x) * ux + (pt.y - cd.orig.y) * uy;
    let snapGuide = [];
    let snapLabel = '';
    if (!e.altKey) {
      const snapHit = findConveyorEndSnap(
        cd.orig,
        cd.endSign,
        pt,
        store.factory.parts || [],
        new Set([hostConv.id]),
        340,
        { isPartVisible: p => store.getPartDisplayState(p) !== 'hidden' }
      );
      if (snapHit) {
        newEndU = snapHit.u;
        snapGuide = [snapHit.guide];
        snapLabel = `🧲 Hít mép "${snapHit.targetName}"`;
      } else {
        // Bắt bước lưới 50mm cho gọn
        const rawSpan = Math.abs(newEndU - fixedEndU);
        const snappedSpan = Math.max(450, Math.min(40000, snapToGrid(rawSpan, 50)));
        newEndU = fixedEndU + cd.endSign * snappedSpan;
      }
    }

    const signedSpan = (newEndU - fixedEndU) * cd.endSign;
    const clampedLen = Math.max(450, Math.min(40000, Math.round(signedSpan)));
    const finalEndU = fixedEndU + cd.endSign * clampedLen;
    const midU = (fixedEndU + finalEndU) * 0.5;
    const newX = Math.round(cd.orig.x + midU * ux);
    const newY = Math.round(cd.orig.y + midU * uy);

    const slopePatch = cd.orig.hEnd != null
      ? (() => {
          const ns = getConveyorSlopeMetrics({ ...cd.orig, l: clampedLen });
          return { hEnd: ns.isSloped ? ns.hEndMm : null };
        })()
      : {};

    const dimElev = visElev + (cd.orig.z || 0) + dragEndHMm;
    scene3d.setAlignmentGuides(snapGuide, dimElev);
    store.updatePart(hostConv.id, { x: newX, y: newY, l: clampedLen, ...slopePatch }, false);
    const aX = cd.orig.x + fixedEndU * ux, aY = cd.orig.y + fixedEndU * uy;
    const bX = cd.orig.x + finalEndU * ux, bY = cd.orig.y + finalEndU * uy;
    renderCadDimensions({
      lines: [{
        ax: aX, ay: aY, bx: bX, by: bY,
        elevMm: dimElev, offsetMm: (cd.orig.w || 600) * 0.5 + 240,
        color: 0x0ea5e9, text: `${t('dim_l')}: ${fmtM(clampedLen)} m`
      }],
      cursorHud: { x: e.clientX, y: e.clientY, text: `${t('dim_l')}: ${fmtM(clampedLen)} m`, sub: `${t('dim_w')}: ${fmtM(cd.orig.w || 600)} m` }
    });
    hint(snapLabel
      ? `${snapLabel} · Dài ${fmtM(clampedLen)}m`
      : `↔ Kéo giãn "${hostConv.name}": ${fmtM(clampedLen)}m (Giữ Alt: kéo tự do)`);
    return;
  }

  if (st.mode === 'dragRailDevice' && st.railDrag) {
    const gpGround = groundPointAt(e.clientX, e.clientY);
    const hostConv = store.factory.parts.find(p => p.id === st.railDrag.partId);
    if (!gpGround || !hostConv) return;
    const visElev = store.getLevelElevationMm(hostConv.levelId || store.activeLevelId);
    const hostSlope = getConveyorSlopeMetrics(hostConv);
    const curSurfaceHMm = hostSlope.isSloped
      ? Math.round(hostSlope.heightAtFracM(st.railDrag.lastFrac ?? 0.5) * 1000)
      : (hostConv.h || 800);
    const dragElevMm = visElev + (hostConv.z || 0) + curSurfaceHMm + Math.round((st.railDrag.elevOffsetM || 0) * 1000);
    const elevPt = scene3d.raycaster?.ray ? intersectRayAtElevMm(scene3d.raycaster.ray, dragElevMm) : null;
    const gp = elevPt || gpGround;
    const local = worldToPartLocal2D(hostConv, gp.x, gp.y);
    const spanMm = Math.max(200, (hostConv.l || 1000) - 120);
    const rawFrac = (local.lx + spanMm * 0.5) / spanMm + (st.railDrag.fracOffset || 0);
    const clampedFrac = Math.max(0.05, Math.min(0.95, Math.round(rawFrac * 200) / 200));
    st.railDrag.lastFrac = clampedFrac;
    const isRet = hostConv.assetId === 'CNV_JIG_RETURN_01' || Boolean(hostConv.traits?.is_return_conveyor);
    const nextAcc = normalizeAccessories(hostConv.accessories, isRet);

    if (st.railDrag.isMountedAcc) {
      const targetItem = (nextAcc.mountedItems || []).find(m => m.id === st.railDrag.deviceId);
      if (targetItem) {
        targetItem.posFrac = clampedFrac;
        const meta = MOUNTED_ACC_BY_ID[targetItem.kind];
        if (meta?.sided && Math.abs(local.lz) > 130) {
          targetItem.side = local.lz < 0 ? 'left' : 'right';
        }
        store.updatePart(hostConv.id, { accessories: nextAcc }, false);
        scene3d.setHoveredRailDevice?.(st.railDrag);
        const posM = ((clampedFrac * (hostConv.l || 1000)) * 0.001).toFixed(2);
        const pct = Math.round(clampedFrac * 100);
        st.railDrag.lastPosM = posM;
        st.railDrag.lastPct = pct;
        const sideTxt = meta?.sided ? ` · Mặt ${targetItem.side === 'left' ? 'Trái' : 'Phải'}` : '';
        hint(`↔ "${meta?.shortName || 'Phụ kiện'}" · vị trí ${posM}m (${pct}%)${sideTxt}`);
      }
    } else {
      const targetDev = (nextAcc.railDevices || []).find(d => d.id === st.railDrag.deviceId);
      if (targetDev) {
        targetDev.posFrac = clampedFrac;
        if (Math.abs(local.lz) > 80) targetDev.side = local.lz < 0 ? 'left' : 'right';
        store.updatePart(hostConv.id, { accessories: nextAcc }, false);
        scene3d.setHoveredRailDevice?.(st.railDrag);
        const posM = ((clampedFrac * (hostConv.l || 1000)) * 0.001).toFixed(2);
        const pct = Math.round(clampedFrac * 100);
        st.railDrag.lastPosM = posM;
        st.railDrag.lastPct = pct;
        const devLabel = RAIL_DEVICE_BY_ID[targetDev.kind]?.shortName || 'Cảm biến';
        hint(`↔ "${devLabel}" · vị trí ${posM}m (${pct}%) · Mặt ${targetDev.side === 'left' ? 'Trái' : 'Phải'}`);
      }
    }
    return;
  }

  if (st.mode === 'resizeStruct' && st.structResize) {
    const r = st.structResize;
    const slabElevZ = r.kind === 'slab' ? (Number(r.orig?.z) || 0) : 0;
    const gp = slabElevZ > 0 ? rectPointAtElev(e.clientX, e.clientY, slabElevZ) : groundPointAt(e.clientX, e.clientY);
    if (!gp) return;
    const visElev = store.getLevelElevationMm(store.activeLevelId);
    const lvId = store.activeLevelId || 'lv-1';

    if (r.kind === 'slab') {
      const slab = (store.factory.slabs || []).find(s => s.id === r.id);
      if (!slab) return;
      const sibs = (store.factory.slabs || []).filter(s => s.id !== slab.id && (s.levelId || 'lv-1') === lvId && Math.abs((Number(s.z) || 0) - slabElevZ) <= 50);
      const lowerAnchorRects = slabElevZ === 0 ? (store.getStructuralAnchorsForLevel?.(lvId)?.rects || []).filter(nb => nb.fromLower) : [];
      const res = resizeRectByHandle(r.orig, r.handle, gp, 500, 500, [...sibs, ...lowerAnchorRects], e.altKey);
      scene3d.setAlignmentGuides(res.guides, visElev + slabElevZ);
      const patch = { x: res.x, y: res.y, w: res.w, d: res.d };
      if (Array.isArray(r.orig?.polys) && r.orig.polys.length > 0) {
        patch.polys = transformSlabPolys(r.orig.polys, r.orig, { x: res.x, y: res.y, w: res.w, d: res.d });
      }
      store.updateSlab(slab.id, patch, false);
      showRectCadDimensions(res.x, res.y, res.w, res.d, visElev + slabElevZ, 0x0ea5e9, '');
      hint(`↔ Kéo mở rộng sàn "${slab.name}": ${fmtM(res.w)} × ${fmtM(res.d)} m (Giữ Alt: bước 5cm)`);
    } else if (r.kind === 'marking') {
      const fm = (store.factory.floorMarkings || []).find(m => m.id === r.id);
      if (!fm) return;
      const sibs = (store.factory.floorMarkings || []).filter(m => m.id !== fm.id && (m.levelId || 'lv-1') === lvId);
      const res = resizeRectByHandle(r.orig, r.handle, gp, 250, 250, sibs, e.altKey);
      scene3d.setAlignmentGuides(res.guides, visElev);
      store.updateFloorMarking(fm.id, { x: res.x, y: res.y, w: res.w, d: res.d }, false);
      showRectCadDimensions(res.x, res.y, res.w, res.d, visElev, 0xf59e0b, 'accent');
      hint(`↔ Kéo mở rộng vạch "${fm.name}": ${fmtM(res.w)} × ${fmtM(res.d)} m (Giữ Alt: bước 5cm)`);
    } else if (r.kind === 'path') {
      const pathObj = (store.factory.paths || []).find(p => p.id === r.id);
      if (!pathObj || !Array.isArray(pathObj.points) || !pathObj.points[r.vertexIndex]) return;
      let pt;
      const guides = [];
      if (e.altKey) {
        scene3d.setActiveSnapAnchorHighlight?.(null);
        pt = { x: Math.round(gp.x / 50) * 50, y: Math.round(gp.y / 50) * 50 };
      } else if (pathObj.kind === 'wall') {
        const adjPt = pathObj.points[r.vertexIndex - 1] || pathObj.points[r.vertexIndex + 1] || null;
        const otherPts = pathObj.points.filter((_, idx) => idx !== r.vertexIndex);
        const wSnap = resolveWallSnapAt(gp, adjPt, false, pathObj.id, otherPts);
        pt = { x: wSnap.x, y: wSnap.y };
        if (wSnap.otrackGuides?.length) guides.push(...wSnap.otrackGuides);
      } else {
        pt = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
      }
      if (!e.altKey && pathObj.kind !== 'wall') {
        for (const adjIdx of [r.vertexIndex - 1, r.vertexIndex + 1]) {
          const adj = pathObj.points[adjIdx];
          if (!adj) continue;
          if (Math.abs(pt.x - adj.x) <= 200) {
            pt.x = adj.x;
            guides.push({ x1: adj.x, y1: adj.y, x2: pt.x, y2: pt.y, kind: 'align' });
          }
          if (Math.abs(pt.y - adj.y) <= 200) {
            pt.y = adj.y;
            guides.push({ x1: adj.x, y1: adj.y, x2: pt.x, y2: pt.y, kind: 'align' });
          }
        }
        if (r.vertexIndex === 0 || r.vertexIndex === pathObj.points.length - 1) {
          pt = snapPathEndpointToExisting(pt, pathObj.kind, pathObj.id, 260);
        }
      }
      scene3d.setAlignmentGuides(guides, visElev);
      pathObj.points[r.vertexIndex] = pt;
      store.emit('geometry');
      hint(`↔ Kéo chỉnh đỉnh ${pathObj.kind === 'wall' ? 'tường' : 'lối đi vạch vàng'} (Giữ Alt: tự do)`);
    }
    return;
  }

  if ((st.mode === 'pressStruct' || st.mode === 'moveStruct') && st.structDrag) {
    const d = st.structDrag;
    if (st.mode === 'pressStruct') {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) <= DRAG_THRESHOLD_PX) return;
      scene3d.setDeferRebuild?.(true);
      store.snapshot();
      st.mode = 'moveStruct';
      d.moved = true;
    }
    const dragZ = d.kind === 'slab' ? (Number(d.z) || 0) : 0;
    const gp = dragZ > 0 ? rectPointAtElev(e.clientX, e.clientY, dragZ) : groundPointAt(e.clientX, e.clientY);
    if (!gp) return;
    const step = d.kind === 'slab' ? 500 : 250;
    const dx = snapToGrid(gp.x - d.gpStart.x, step);
    const dy = snapToGrid(gp.y - d.gpStart.y, step);
    const visElev = store.getLevelElevationMm(store.activeLevelId) + dragZ;

    if (d.kind === 'marking') {
      const fm = (store.factory.floorMarkings || []).find(m => m.id === d.id);
      if (!fm) return;
      let nx = d.origX + dx;
      let ny = d.origY + dy;
      if (!e.altKey) {
        const snapped = store.snapRectToNeighbors({ ...fm, x: nx, y: ny }, 'marking', fm.id, 240);
        nx = snapped.x;
        ny = snapped.y;
        scene3d.setAlignmentGuides(snapped.guides, visElev);
        hint(snapped.willMerge
          ? '🧲 Sát mép ô vạch cùng loại — Thả chuột để tự GỘP chung! (Giữ Alt để không gộp)'
          : `Kéo dời "${fm.name}" (${fmtM(fm.w)}×${fmtM(fm.d)}m)`);
      } else {
        scene3d.setAlignmentGuides([]);
      }
      store.updateFloorMarking(fm.id, { x: nx, y: ny }, false);
      showRectCadDimensions(nx, ny, fm.w, fm.d, visElev, 0xf59e0b, 'accent');
    } else if (d.kind === 'slab') {
      const slab = (store.factory.slabs || []).find(s => s.id === d.id);
      if (!slab) return;
      let nx = d.origX + dx;
      let ny = d.origY + dy;
      if (!e.altKey) {
        const snapped = store.snapRectToNeighbors({ ...slab, x: nx, y: ny }, 'slab', slab.id, 260);
        nx = snapped.x;
        ny = snapped.y;
        scene3d.setAlignmentGuides(snapped.guides, visElev);
        hint(`Kéo dời "${slab.name}" (${fmtM(slab.w)}×${fmtM(slab.d)}m)`);
      } else {
        scene3d.setAlignmentGuides([]);
      }
      store.updateSlab(slab.id, { x: nx, y: ny }, false);
      showRectCadDimensions(nx, ny, slab.w, slab.d, visElev, 0x0ea5e9, '');
    } else if (d.kind === 'path') {
      const pathObj = (store.factory.paths || []).find(p => p.id === d.id);
      if (!pathObj || !d.origPts?.length) return;
      let nextPts = d.origPts.map(pt => ({ x: pt.x + dx, y: pt.y + dy }));
      if (!e.altKey && nextPts.length >= 2) {
        const s0 = snapPathEndpointToExisting(nextPts[0], pathObj.kind, pathObj.id, 260);
        const sEnd = snapPathEndpointToExisting(nextPts[nextPts.length - 1], pathObj.kind, pathObj.id, 260);
        let shiftX = 0, shiftY = 0, snappedEp = null;
        if (s0.x !== nextPts[0].x || s0.y !== nextPts[0].y) {
          shiftX = s0.x - nextPts[0].x;
          shiftY = s0.y - nextPts[0].y;
          snappedEp = s0;
        } else if (sEnd.x !== nextPts[nextPts.length - 1].x || sEnd.y !== nextPts[nextPts.length - 1].y) {
          shiftX = sEnd.x - nextPts[nextPts.length - 1].x;
          shiftY = sEnd.y - nextPts[nextPts.length - 1].y;
          snappedEp = sEnd;
        }
        if (snappedEp) {
          nextPts = nextPts.map(pt => ({ x: pt.x + shiftX, y: pt.y + shiftY }));
          hint('🧲 Đã hít đầu mút — Thả chuột để tự nối gộp!');
        } else {
          hint(pathObj.kind === 'wall' ? 'Đang kéo dời đoạn tường' : 'Đang kéo dời lối đi vạch vàng');
        }
      }
      pathObj.points = nextPts;
      store.emit('geometry');
    }
    return;
  }

  if (isBuildToolActive() && (buildTool === 'wall' || buildTool === 'aisle_5s') && st.wallPts.length) {
    const gp = groundPointAt(e.clientX, e.clientY);
    if (gp) {
      const last = st.wallPts[st.wallPts.length - 1];
      const wSnap = buildTool === 'wall' ? resolveWallSnapAt(gp, last, e.altKey, null, st.wallPts) : null;
      const raw = wSnap ? { x: wSnap.x, y: wSnap.y } : { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
      const curr = wSnap ? raw : (e.altKey ? raw : applyOrthoPoint(last, raw));
      st._wallHoverPt = curr;
      const lenMm = Math.round(Math.hypot(curr.x - last.x, curr.y - last.y));
      const guides = [];
      for (let i = 0; i < st.wallPts.length - 1; i++) {
        guides.push({ x1: st.wallPts[i].x, y1: st.wallPts[i].y, x2: st.wallPts[i + 1].x, y2: st.wallPts[i + 1].y, kind: 'spacing' });
      }
      guides.push({ x1: last.x, y1: last.y, x2: curr.x, y2: curr.y, kind: 'align' });
      if (wSnap?.otrackGuides?.length) {
        guides.push(...wSnap.otrackGuides);
      }
      const visWallElev = store.getLevelElevationMm(store.activeLevelId);
      scene3d.setAlignmentGuides(guides, visWallElev);
      const deg = Math.round(((Math.atan2(curr.y - last.y, curr.x - last.x) * 180 / Math.PI) + 360) % 180);
      const dimValTxt = st.wallLengthTyped ? `${st.wallLengthTyped} m ↵` : `${fmtM(lenMm)} m`;
      const osnapBadge = wSnap ? formatWallOsnapBadge(wSnap) : '';
      renderCadDimensions({
        lines: [{
          ax: last.x, ay: last.y, bx: curr.x, by: curr.y,
          elevMm: visWallElev, offsetMm: 280,
          color: buildTool === 'aisle_5s' ? 0xf59e0b : (wSnap?.snapped ? 0x10b981 : 0x0ea5e9),
          badgeClass: st.wallLengthTyped || buildTool === 'aisle_5s' ? 'accent' : '',
          text: `${t('dim_l')}: ${dimValTxt} · ${deg}°`
        }],
        cursorHud: { x: e.clientX, y: e.clientY, text: `${t('dim_l')}: ${dimValTxt}`, sub: osnapBadge || `${deg}°` }
      });
      const kindLbl = buildTool === 'aisle_5s' ? 'Đoạn lối đi vàng' : 'Đoạn tường';
      const anchStr = osnapBadge ? ` · ${osnapBadge}` : '';
      const typedStr = st.wallLengthTyped ? ` [${st.wallLengthTyped}m + Enter]` : '';
      hint(`╱ ${kindLbl}: ${fmtM(lenMm)} m${anchStr}${typedStr}`);
    }
    return;
  }

  if (st.mode === 'marqueeSelect' && st.marqueeStart) {
    updateSelMarqueeBox(e.clientX, e.clientY);
    return;
  }

  if (st.press && !st.press.partId && Math.hypot(e.clientX - st.press.x, e.clientY - st.press.y) > DRAG_THRESHOLD_PX) {
    clearTimeout(st.holdTimer);
  }

  if (st.mode === 'pressPart' && st.press) {
    // Khi giữ Shift/Ctrl click chọn gom từng đối tượng, không lỡ kích hoạt kéo dời khi tay hơi rung!
    if (st.press.multiClick) return;
    if (Math.hypot(e.clientX - st.press.x, e.clientY - st.press.y) > DRAG_THRESHOLD_PX) {
      clearTimeout(st.holdTimer);
      const part = store.getPart ? store.getPart(st.press.partId) : store.factory.parts.find(p => p.id === st.press.partId);
      if (part && part.lineId === 'line-struct') {
        toast('Cột kết cấu mẫu được khóa cố định', true);
        st.mode = 'idle';
        st.press = null;
        return;
      }
      if (part) beginMove(part, st.press.x, st.press.y, st.press.visualLevelId || null);
    }
    return;
  }

  if (st.mode === 'movePart' && st.tpl) {
    const exclude = new Set([st.movingId, ...st.stackedFollowers.map(f => f.id)]);
    updateCandidate(e.clientX, e.clientY, st.tpl, exclude, e.altKey);
    return;
  }

  if (st.mode === 'placing' && st.tpl) {
    if (e.target === canvas) updateCandidate(e.clientX, e.clientY, st.tpl, new Set(), e.altKey);
    return;
  }

  if (st.mode === 'idle' && e.target === canvas && !e.buttons && (workspaceMode === 'furnish' || workspaceMode === 'sim')) {
    _idleHoverEvt = { clientX: e.clientX, clientY: e.clientY, altKey: Boolean(e.altKey) };
    if (_idleHoverRaf) return;
    _idleHoverRaf = requestAnimationFrame(() => {
      _idleHoverRaf = null;
      const ev = _idleHoverEvt;
      if (!ev || st.mode !== 'idle' || store.floorPickerOpen) return;
      const hx = ev.clientX, hy = ev.clientY;
      const isFurnish = workspaceMode === 'furnish';
      const sh = (isFurnish && isBuildToolActive()) ? structHandleAtPointer(hx, hy) : null;
      const hoverConvEnd = (isFurnish && !sh && !isBuildToolActive()) ? scene3d.pickConvEndHandleAt?.(hx, hy) : null;
      const hoverRail = (isFurnish && !sh && !hoverConvEnd && !isBuildToolActive()) ? scene3d.pickRailDeviceAt?.(hx, hy) : null;
      const hoverRoute = (!sh && !hoverConvEnd && !hoverRail && !isBuildToolActive()) ? scene3d.pickRouteAt?.(hx, hy) : null;

      if (isFurnish && isBuildToolActive() && (buildTool === 'slab' || buildTool === 'room' || buildTool === 'wall') && !sh) {
        const gpPreview = groundPointAt(hx, hy);
        if (gpPreview) {
          if (buildTool === 'wall') {
            const wSnapPrev = resolveWallSnapAt(gpPreview, null, ev.altKey, null, []);
            const bdg = formatWallOsnapBadge(wSnapPrev);
            if (bdg) hint(bdg);
            if (wSnapPrev.otrackGuides?.length) {
              scene3d.setAlignmentGuides(wSnapPrev.otrackGuides, store.getLevelElevationMm(store.activeLevelId));
            } else {
              scene3d.setAlignmentGuides([]);
            }
          } else {
            const anchPrev = snapBuildPointToAnchors(gpPreview, 500, ev.altKey);
            if (anchPrev?.fromLower) {
              hint(`🧲 ${t('snap_lower_wall_anchor')}`);
            }
          }
        }
      }

      if (sh) {
        canvas.style.cursor = cursorForStructHandle(sh);
      } else if (hoverConvEnd) {
        canvas.style.cursor = 'ew-resize';
      } else if (hoverRail) {
        canvas.style.cursor = 'ew-resize';
        scene3d.setHoveredRailDevice?.(hoverRail);
        const hostConv = store.factory.parts.find(p => p.id === hoverRail.partId);
        const devLabel = hoverRail.isMountedAcc
          ? (MOUNTED_ACC_BY_ID[hoverRail.kind]?.shortName || 'Phụ kiện')
          : (RAIL_DEVICE_BY_ID[hoverRail.kind]?.shortName || 'Cảm biến');
        if (hostConv) {
          const isRetHost = hostConv.assetId === 'CNV_JIG_RETURN_01' || Boolean(hostConv.traits?.is_return_conveyor);
          const curAcc = normalizeAccessories(hostConv.accessories, isRetHost);
          const curItem = hoverRail.isMountedAcc
            ? (curAcc.mountedItems || []).find(m => m.id === hoverRail.deviceId)
            : (curAcc.railDevices || []).find(d => d.id === hoverRail.deviceId);
          const frac = Number(curItem?.posFrac ?? 0.5);
          const posM = ((frac * (hostConv.l || 1000)) * 0.001).toFixed(2);
          const sideTxt = hoverRail.sided !== false && curItem?.side
            ? ` · Mặt ${curItem.side === 'left' ? 'Trái' : 'Phải'}`
            : '';
          hint(`↔ Kéo trượt "${devLabel}" dọc băng tải · ${posM}m (${Math.round(frac * 100)}%)${sideTxt}`);
        } else {
          hint(`↔ Kéo trượt "${devLabel}" dọc băng tải`);
        }
        st.hoverRailActive = true;
      } else if (hoverRoute) {
        canvas.style.cursor = 'pointer';
        scene3d.setHoveredRoute?.(hoverRoute);
        hint(`✕ ${t('route_dblclick_del_hint')}`);
        st.hoverRouteActive = true;
      } else if (!isBuildToolActive() && partAtPointer(hx, hy)) {
        canvas.style.cursor = 'grab';
      } else if (
        isFurnish && buildTool === 'edit_slab' && (
          markingAtPointer(hx, hy) ||
          aisleAtPointer(hx, hy) ||
          wallAtPointer(hx, hy) ||
          slabAtPointer(hx, hy)
        )
      ) {
        canvas.style.cursor = 'move';
      } else {
        canvas.style.cursor = (isFurnish && isBuildToolActive()) ? 'crosshair' : 'default';
      }

      if (!hoverRail && st.hoverRailActive) {
        st.hoverRailActive = false;
        scene3d.setHoveredRailDevice?.(null);
        if (!hoverRoute) hint(null);
      }
      if (!hoverRoute && st.hoverRouteActive) {
        st.hoverRouteActive = false;
        scene3d.setHoveredRoute?.(null);
        if (!hoverRail) hint(null);
      }
    });
  } else {
    if (st.hoverRailActive && st.mode === 'idle') {
      st.hoverRailActive = false;
      scene3d.setHoveredRailDevice?.(null);
      hint(null);
    }
    if (st.hoverRouteActive && st.mode === 'idle') {
      st.hoverRouteActive = false;
      scene3d.setHoveredRoute?.(null);
      hint(null);
    }
  }
});

window.addEventListener('pointerup', (e) => {
  if (!ready) return;

  if (e.button === 1 && st.middlePan) {
    const mp = st.middlePan;
    _endMiddlePanState();
    if (!mp.moved && e.target === canvas) {
      const now = performance.now();
      if (now - lastMidClickTime < 340) {
        scene3d.frameVisibleOrSelected(false, false);
        toast('🔍 Zoom toàn cảnh (Zoom Extents)');
        lastMidClickTime = 0;
      } else {
        lastMidClickTime = now;
      }
    } else {
      lastMidClickTime = 0;
    }
    return;
  }
  clearTimeout(st.holdTimer);
  scene3d.controls.enabled = true;
  scene3d.setDeferRebuild?.(false);

  if (store.floorPickerOpen) {
    const fpStart = floorPickerClickStart;
    floorPickerClickStart = null;
    if (fpStart && e.button === 0 && e.target === canvas && Math.hypot(e.clientX - fpStart.x, e.clientY - fpStart.y) <= 6) {
      const fpHit = scene3d.floorPickerAtPointer?.(e.clientX, e.clientY);
      if (fpHit?.kind === 'add_level') {
        if (!guardNotViewOnlyShare()) return;
        const lv = store.addCoaxialLevel({ activateNow: false });
        renderLevelsBar();
        scene3d.flyToFloorStackOverview?.(520);
        toast(t('lv_added_toast', { name: localizeLevelName(lv.name), elev: fmtM(lv.elevation) }));
      } else if (fpHit?.kind === 'workshop') {
        closeFloorStackPicker3D(fpHit.levelId, null, fpHit.workshopId);
      } else if (fpHit?.kind === 'level') {
        closeFloorStackPicker3D(fpHit.levelId);
      } else {
        closeFloorStackPicker3D(null);
      }
    }
    return;
  }

  if (e.button === 2 && st.rclick) {
    const rc = st.rclick;
    st.rclick = null;
    if (Math.hypot(e.clientX - rc.x, e.clientY - rc.y) < 5 && e.target === canvas && st.mode === 'idle') {
      const hitPart = partAtPointer(e.clientX, e.clientY);
      if (hitPart) {
        closeTrayContext();
        lastPickAnchor = { x: e.clientX, y: e.clientY };
        suppressSelToolbarOnce = true;
        store.selectedIds = new Set([hitPart.id]);
        store.emit('selection');
        openAccPanelAt(hitPart, e.clientX, e.clientY);
      } else {
        hideAccPanel();
        openTrayContextAt(e.clientX, e.clientY);
      }
      return;
    }
  }

  if (st.mode === 'marqueeSelect' && st.marqueeStart) {
    const ms = st.marqueeStart;
    st.marqueeStart = null;
    st.mode = 'idle';
    if (selMarquee) selMarquee.classList.add('hidden');
    hint(null);
    if (Math.hypot(e.clientX - ms.sx, e.clientY - ms.sy) > 10) {
      lastPickAnchor = { x: e.clientX, y: e.clientY };
      commitMarqueeSelection(ms.sx, ms.sy, e.clientX, e.clientY, e.shiftKey);
    }
    st.press = null;
    return;
  }

  if (st.mode === 'drawGuideLine') {
    return;
  }

  if (st.mode === 'calibrateUnderlay') {
    return;
  }

  if (st.mode === 'moveUnderlay') {
    if (st.ulMoveDrag) {
      const md = st.ulMoveDrag;
      st.ulMoveDrag = null;
      scene3d.controls.enabled = true;
      const entry = blueprintUnderlays.get(md.levelId);
      if (entry) {
        saveUnderlayIdb(md.levelId, entry).catch(() => {});
        renderUnderlayPanel();
      }
    }
    return;
  }

  if (st.mode === 'drawChutePath') {
    return;
  }

  if (st.mode === 'dragChuteNode' && st.chuteNodeDrag) {
    const nd = st.chuteNodeDrag;
    if (nd.pointerId !== e.pointerId || e.button !== 0) {
      scene3d.controls.enabled = false;
      return;
    }
    const hostChute = store.getPart(nd.partId);
    if (nd.pending) previewChuteMove(nd, nd.pending);
    cancelChuteMove();
    if (hostChute?.chutePath === nd.source && nd.path?.length >= 2) {
      const before = nd.source[nd.nodeIdx], after = nd.path[nd.nodeIdx];
      if (before.dx === after.dx && before.dy === after.dy) return;
      let maxAbsX = 700, maxAbsY = 600;
      for (const pt of nd.path) {
        maxAbsX = Math.max(maxAbsX, Math.abs(Number(pt.dx) || 0) + 700);
        maxAbsY = Math.max(maxAbsY, Math.abs(Number(pt.dy) || 0) + 700);
      }
      store.updatePart(hostChute.id, { chutePath: nd.path, l: Math.max(1400, Math.round(maxAbsX * 2)), w: Math.max(1200, Math.round(maxAbsY * 2)) }, true);
      updateSelToolbar();
      if (accPanel && !accPanel.classList.contains('hidden')) {
        renderAccPanel(hostChute);
      }
    }
    return;
  }

  if (st.mode === 'drawVehPath') {
    const gp = groundPointAt(e.clientX, e.clientY);
    if (gp && st.vehRoutePts.length) {
      const sp = { x: snapToGrid(gp.x, 250), y: snapToGrid(gp.y, 250) };
      const last = st.vehRoutePts[st.vehRoutePts.length - 1];
      const nextPt = e.altKey ? sp : applyOrthoPoint(last, sp);
      const veh = store.factory.parts.find(x => x.id === st.vehRouteId);
      scene3d.setRouteDraftOverlay([...st.vehRoutePts, nextPt], store.getLevelElevationMm(veh?.levelId || store.activeLevelId));
    }
    return;
  }

  if (st.mode === 'drawVehPath') {
    return;
  }

  if (st.mode === 'zoomWin' && st.zoomStart) {
    zoomMarquee.classList.add('hidden');
    const s = st.zoomStart;
    st.zoomStart = null;
    st.mode = 'idle';
    hint(null);
    if (Math.hypot(e.clientX - s.sx, e.clientY - s.sy) > 16) {
      applyZoomWindow(s.sx, s.sy, e.clientX, e.clientY);
    } else {
      scene3d.frameVisibleOrSelected(false, false);
    }
    return;
  }

  if (st.mode === 'drawRect' && st.rectStart) {
    const elevOff = (buildTool === 'slab' ? (Number(st.rectElevZ) || 0) : 0);
    const gp = elevOff > 0 ? rectPointAtElev(e.clientX, e.clientY, elevOff) : groundPointAt(e.clientX, e.clientY);
    const start = st.rectStart;
    const snapStep = buildTool === 'zone_5s' ? 250 : 500;
    const useAnch = (buildTool === 'slab' || buildTool === 'room') && elevOff === 0;
    const anch = (gp && useAnch) ? snapBuildPointToAnchors(gp, snapStep, e.altKey) : null;
    const endPt = gp
      ? (anch ? { x: anch.x, y: anch.y } : { x: snapToGrid(gp.x, snapStep), y: snapToGrid(gp.y, snapStep) })
      : null;
    clearBuildDrafts();
    st.mode = 'idle';
    if (endPt) {
      commitSlabOrRoom(start, endPt, e.altKey, elevOff);
    }
    setBuildTool(buildTool);
    return;
  }

  if (st.mode === 'dragConvEnd' && st.convEndDrag) {
    const hostConv = store.factory.parts.find(p => p.id === st.convEndDrag.partId);
    st.convEndDrag = null;
    st.mode = 'idle';
    scene3d.controls.enabled = true;
    scene3d.setAlignmentGuides([]);
    clearCadDimensions();
    hint(null);
    if (workspaceMode === 'sim') {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics());
    }
    if (hostConv) {
      updateSelToolbar();
      toast(`✓ Đã chỉnh chiều dài "${hostConv.name}": ${fmtM(hostConv.l)}m`);
    }
    return;
  }

  if (st.mode === 'dragRailDevice' && st.railDrag) {
    const rd = st.railDrag;
    const hostConv = store.factory.parts.find(p => p.id === rd.partId);
    st.railDrag = null;
    st.mode = 'idle';
    scene3d.controls.enabled = true;
    scene3d.setHoveredRailDevice?.(null);
    hint(null);
    if (hostConv && !accPanel.classList.contains('hidden')) {
      renderAccPanel(hostConv);
    }
    toast(`✓ Đã trượt "${rd.label || 'Phụ kiện'}" tới vị trí ${rd.lastPosM || '0.00'}m (${rd.lastPct ?? 50}%)`);
    return;
  }

  if (st.mode === 'resizeStruct' && st.structResize) {
    const r = st.structResize;
    st.structResize = null;
    st.mode = 'idle';
    scene3d.setAlignmentGuides([]);
    scene3d.setActiveSnapAnchorHighlight?.(null);
    clearCadDimensions();
    hint(null);
    if (r.kind === 'marking') {
      if (!e.altKey) {
        const n = store.mergeFloorMarkingWithNeighbors(r.id, false, false);
        const fm = (store.factory.floorMarkings || []).find(m => m.id === r.id);
        syncBuildBarTo5s(fm, null);
        if (n > 0 && fm) toast(`🧲 Đã gộp chung vào ${fm.name} (${fmtM(fm.w)}×${fmtM(fm.d)}m)`);
      } else {
        const fm = (store.factory.floorMarkings || []).find(m => m.id === r.id);
        syncBuildBarTo5s(fm, null);
      }
    } else if (r.kind === 'slab') {
      const slab = (store.factory.slabs || []).find(s => s.id === r.id);
      syncBuildBarToSlab(slab);
      renderLevelsBar();
    } else if (r.kind === 'path') {
      if (!e.altKey) {
        const n = store.mergePathWithNeighbors(r.id, 260, false);
        const pt = (store.factory.paths || []).find(p => p.id === r.id);
        syncBuildBarTo5s(null, pt);
        if (n > 0) toast('🧲 Đã nối gộp thành 1 tuyến liền mạch');
      } else {
        const pt = (store.factory.paths || []).find(p => p.id === r.id);
        syncBuildBarTo5s(null, pt);
      }
    }
    return;
  }

  if (st.mode === 'pressStruct' || st.mode === 'moveStruct') {
    const d = st.structDrag;
    st.structDrag = null;
    st.mode = 'idle';
    scene3d.setAlignmentGuides([]);
    scene3d.setActiveSnapAnchorHighlight?.(null);
    clearCadDimensions();
    hint(null);
    if (d && d.moved && !e.altKey) {
      if (d.kind === 'marking') {
        const n = store.mergeFloorMarkingWithNeighbors(d.id, false, false);
        const fm = (store.factory.floorMarkings || []).find(m => m.id === d.id);
        syncBuildBarTo5s(fm, null);
        if (n > 0 && fm) toast(`🧲 Đã gộp chung vào ${fm.name} (${fmtM(fm.w)}×${fmtM(fm.d)}m)`);
      } else if (d.kind === 'slab') {
        const slab = (store.factory.slabs || []).find(s => s.id === d.id);
        syncBuildBarToSlab(slab);
        renderLevelsBar();
      } else if (d.kind === 'path') {
        const n = store.mergePathWithNeighbors(d.id, 260, false);
        const pt = (store.factory.paths || []).find(p => p.id === d.id);
        syncBuildBarTo5s(null, pt);
        if (n > 0) toast('🧲 Đã nối gộp thành 1 tuyến liền mạch');
      }
    }
    return;
  }

  if (st.mode === 'drawWall') {
    st.mode = 'idle';
    return;
  }

  if (st.mode === 'movePart') {
    endMove(true);
    return;
  }
  if (st.mode === 'pressPart') {
    st.mode = 'idle';
    st.press = null;
    updateSelToolbar();
    return;
  }
  if (st.mode === 'idle' && st.press && !st.press.partId && !st.press.onRoute && e.target === canvas &&
      Math.hypot(e.clientX - st.press.x, e.clientY - st.press.y) <= DRAG_THRESHOLD_PX) {
    if (store.selectedIds.size) {
      store.selectedIds.clear();
      store.emit('selection');
    }
  }
  st.press = null;
});

function openArchEditAtPointer(clientX, clientY) {
  const syncArchActiveLevel = (lvId) => {
    if (
      lvId &&
      store.activeLevelId !== lvId &&
      store.spatialScopeMode !== 'workshop' &&
      store.getLevelDisplayMode(lvId) === 'full'
    ) {
      store.activeLevelId = lvId;
      syncGroundPlaneToActiveLevel();
      renderLevelsBar();
    }
  };
  const fm = markingAtPointer(clientX, clientY);
  if (fm) {
    syncArchActiveLevel(fm.levelId || 'lv-1');
    lastArchEditAnchor = { x: clientX, y: clientY };
    store.selectedIds.clear();
    store.selectedMarkingId = fm.id;
    store.selectedPathId = null;
    store.selectedSlabId = null;
    buildTool = 'edit_slab';
    syncBuildBarTo5s(fm, null);
    store.emit('selection');
    updateSelToolbar();
    hint(t('editing_arch'));
    return true;
  }
  const aisle = aisleAtPointer(clientX, clientY);
  const wall = !aisle ? wallAtPointer(clientX, clientY) : null;
  const hitPath = aisle || wall;
  if (hitPath) {
    syncArchActiveLevel(hitPath.levelId || 'lv-1');
    lastArchEditAnchor = { x: clientX, y: clientY };
    store.selectedIds.clear();
    store.selectedPathId = hitPath.id;
    store.selectedMarkingId = null;
    store.selectedSlabId = null;
    buildTool = 'edit_slab';
    syncBuildBarTo5s(null, hitPath);
    store.emit('selection');
    updateSelToolbar();
    hint(t('editing_arch'));
    return true;
  }
  const slab = slabAtPointer(clientX, clientY);
  if (slab) {
    syncArchActiveLevel(slab.levelId || 'lv-1');
    lastArchEditAnchor = { x: clientX, y: clientY };
    store.selectedIds.clear();
    store.selectedSlabId = slab.id;
    store.selectedMarkingId = null;
    store.selectedPathId = null;
    buildTool = 'edit_slab';
    syncBuildBarToSlab(slab);
    store.emit('selection');
    updateSelToolbar();
    hint(t('editing_arch'));
    return true;
  }
  return false;
}

canvas.addEventListener('dblclick', (e) => {
  if (!ready) return;
  if (workspaceMode === 'present' || store.isViewOnlyShareLocked()) {
    const part = partAtPointer(e.clientX, e.clientY);
    if (part) {
      const span = Math.max(2400, (part.l || 1000) * 2.2, (part.w || 1000) * 2.2);
      scene3d.flyToStandardView('iso', {
        minX: part.x - span * 0.5, maxX: part.x + span * 0.5,
        minY: part.y - span * 0.5, maxY: part.y + span * 0.5,
        cx: part.x, cy: part.y, cz: (part.z || 0) + (part.h || 900) * 0.45,
        span, spanX: span, spanY: span
      }, 420);
    }
    return;
  }
  if (performance.now() - _last3DRouteDeletedAt < 300) return;
  if (isBuildToolActive() && (buildTool === 'wall' || buildTool === 'aisle_5s') && st.wallPts.length) {
    finishWallDraft();
    return;
  }
  if (!isBuildToolActive()) {
    const rtHit = scene3d.pickRouteAt?.(e.clientX, e.clientY);
    if (rtHit && delete3DRouteHit(rtHit)) {
      _last3DRouteDeletedAt = performance.now();
      return;
    }
  }
  const part = partAtPointer(e.clientX, e.clientY);
  if (part) {
    store.selectedIds = new Set([part.id]);
    store.emit('selection');
    scene3d.frameVisibleOrSelected(true, false);
    return;
  }
  // Nhấp đúp chuột trái trực tiếp vào Sàn / Tường / Vạch 5S / Lối đi Vàng -> tự động vào chế độ Sửa!
  if (workspaceMode === 'furnish' && (!buildTool || buildTool === 'edit_slab')) {
    clearTimeout(st.holdTimer);
    if (st.mode === 'marqueeSelect') {
      selMarquee?.classList.add('hidden');
      st.mode = 'idle';
      scene3d.controls.enabled = true;
    }
    openArchEditAtPointer(e.clientX, e.clientY);
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// Chặn menu ngữ cảnh mặc định của trình duyệt trên toàn bộ sân khấu & popup nổi (trừ ô nhập liệu)
stage.addEventListener('contextmenu', (e) => {
  if (e.target && typeof e.target.closest === 'function' && e.target.closest('input, textarea, [contenteditable="true"]')) return;
  e.preventDefault();
});

// ==================== PHÍM TẮT (BAO GỒM PHÍM Z ZOOM CAD & GÕ SỐ ĐO TƯỜNG) ====================
window.addEventListener('keydown', (e) => {
  if (popups.isPromptOpen?.()) {
    if (e.key === 'Escape') {
      e.preventDefault();
      popups.closeTopmost();
    }
    return;
  }
  if (e.target.matches('input, textarea, select, [contenteditable]')) return;
  const k = e.key.toLowerCase();

  if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    if (workspaceMode !== 'sim' && workspaceMode !== 'present') setWorkspaceMode('sim');
    if (simEngine.running) {
      simEngine.pause();
      toast(t('pause'));
    } else {
      simEngine.play();
      toast(t('play'));
    }
    return;
  }

  // Phím tắt riêng cho Chế độ Trình chiếu: P / Esc thoát, ← / → chuyển chuyền, W A S D đi bộ 1.65m!
  if (workspaceMode === 'present') {
    if (k === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setWorkspaceMode(store.isViewOnlyShareLocked() ? 'sim' : 'furnish');
      return;
    }
    if (k === 'escape') {
      e.preventDefault();
      if (hasOpenHudDropdown()) {
        closeAllMenus();
        return;
      }
      if (!document.getElementById('presentInspectCard')?.classList.contains('hidden')) {
        document.getElementById('presentInspectCard').classList.add('hidden');
        return;
      }
      if (popups.closeTopmost?.()) {
        return;
      }
      if (presState.camMode === 'walk') {
        setPresentationCamMode('free');
        return;
      }
      if (store.isViewOnlyShareLocked()) {
        setWorkspaceMode('sim');
        return;
      }
      setWorkspaceMode('furnish');
      return;
    }
    if (presState.camMode === 'walk' && ['w', 'a', 's', 'd', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      e.preventDefault();
      presState.walkKeys.add(k);
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      stepPresentationTrack(1);
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      stepPresentationTrack(-1);
      return;
    }
    // Cho phép dùng phím tắt ViewCube (1/3/7/9/0) trong Trình chiếu nhưng khóa toàn bộ phím sửa thiết kế (Ctrl+Z/R/Delete/Z/I)!
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const viewKeyMap = { '1': 'front', '3': 'right', '7': 'top', '9': 'bottom', '0': 'iso' };
      if (viewKeyMap[k]) {
        e.preventDefault();
        flyViewCubeStandard(viewKeyMap[k]);
        return;
      }
    }
    return;
  }

  if (st.mode === 'drawGuideLine') {
    if (k === 'escape') {
      e.preventDefault();
      exitGuideLineMode();
      return;
    }
    if (k === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      st.guideVertical = !st.guideVertical;
      toast(st.guideVertical ? '📏 ↕ Z' : '📏 ↔ XY');
      if (st.guideStart) {
        const lvId = store.activeLevelId || 'lv-1';
        const lvElev = store.getLevelElevationMm(lvId);
        scene3d.setGuideDraftOverlay?.({
          ax: st.guideStart.x,
          ay: st.guideStart.y,
          az: st.guideStart.z || 0,
          bx: st.guideVertical ? st.guideStart.x : (st.guideHover?.x ?? st.guideStart.x),
          by: st.guideVertical ? st.guideStart.y : (st.guideHover?.y ?? st.guideStart.y),
          bz: st.guideVertical ? (st.guideHover?.z ?? 0) : (st.guideStart.z || 0),
          vertical: st.guideVertical
        }, lvElev);
      }
      hint(st.guideVertical ? '📏 ↕ Z (Đo chiều cao) · Nhập mét + Enter' : `${t('guide_line_hint')} · Z / Shift: ↕`);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !st.guideStart) {
      e.preventDefault();
      const lvId = store.activeLevelId || 'lv-1';
      for (let i = cadGuideLines.length - 1; i >= 0; i--) {
        if ((cadGuideLines[i]?.levelId || 'lv-1') === lvId) {
          cadGuideLines.splice(i, 1);
          syncGuideLinesTo3D();
          toast(`${t('guide_line_clear')} (-1)`);
          break;
        }
      }
      return;
    }
    if (st.guideStart) {
      if (/^[0-9.,]$/.test(e.key)) {
        e.preventDefault();
        st.guideLenTyped = (st.guideLenTyped || '') + (e.key === ',' ? '.' : e.key);
        hint(st.guideVertical ? `📏 ↕ ${st.guideLenTyped} m → Enter` : `📏 ${st.guideLenTyped} m → Enter`);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        if (st.guideLenTyped) {
          st.guideLenTyped = st.guideLenTyped.slice(0, -1);
          hint(st.guideLenTyped ? `📏 ${st.guideVertical ? '↕ ' : ''}${st.guideLenTyped} m → Enter` : `${t('guide_line_hint')} · Z / Shift: ↕`);
        } else {
          st.guideStart = null;
          st.guideHover = null;
          scene3d.setGuideDraftOverlay?.(null, 0);
          hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const meters = parseFloat(st.guideLenTyped || '');
        if (Number.isFinite(meters) && meters >= 0.05) {
          const lenMm = Math.round(meters * 1000);
          let ptB;
          if (st.guideVertical || e.shiftKey) {
            const curDz = (st.guideHover?.z ?? (st.guideStart.z || 0) + 1000) - (st.guideStart.z || 0);
            const sign = curDz < -20 ? -1 : 1;
            ptB = {
              x: st.guideStart.x,
              y: st.guideStart.y,
              z: Math.max(0, Math.round((st.guideStart.z || 0) + sign * lenMm))
            };
          } else if (st.guideHover) {
            const dx = st.guideHover.x - st.guideStart.x;
            const dy = st.guideHover.y - st.guideStart.y;
            const dist = Math.hypot(dx, dy);
            const ux = dist > 1 ? dx / dist : 1;
            const uy = dist > 1 ? dy / dist : 0;
            ptB = {
              x: Math.round(st.guideStart.x + ux * lenMm),
              y: Math.round(st.guideStart.y + uy * lenMm),
              z: st.guideStart.z || 0
            };
          }
          if (ptB) {
            commitGuideLineSegment(st.guideStart, ptB);
            st.guideStart = null;
            st.guideHover = null;
            st.guideLenTyped = '';
            scene3d.setGuideDraftOverlay?.(null, 0);
            hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
          }
        }
        return;
      }
    }
  }

  if (st.mode === 'calibrateUnderlay' || st.mode === 'moveUnderlay') {
    if (k === 'escape') {
      e.preventDefault();
      cancelUnderlayInteractiveMode();
      return;
    }
  }

  if (st.mode === 'drawChutePath') {
    if (e.key === 'Enter') { e.preventDefault(); finishChutePathDraft(true); return; }
    if (k === 'escape') { e.preventDefault(); finishChutePathDraft(false); return; }
    if (e.key === 'Backspace' && st.chuteDrawPts.length > 0) {
      e.preventDefault();
      st.chuteDrawPts.pop();
      updateChutePathPreview(null);
      return;
    }
  }

  if (st.mode === 'drawVehPath') {
    if (e.key === 'Enter') { e.preventDefault(); finishVehRouteDraft(true); return; }
    if (k === 'escape') { e.preventDefault(); finishVehRouteDraft(false); return; }
  }

  // Gõ số chiều dài trực tiếp khi đang vẽ tường hoặc lối đi vạch vàng (VD: gõ 8.5 + Enter -> dài đúng 8.5m!)
  if (isBuildToolActive() && (buildTool === 'wall' || buildTool === 'aisle_5s') && st.wallPts.length > 0) {
    if (/^[0-9.,]$/.test(e.key)) {
      st.wallLengthTyped += e.key === ',' ? '.' : e.key;
      hint(`╱ Nhập chiều dài tường: ${st.wallLengthTyped} m — Bấm Enter để chốt`);
      return;
    }
    if (e.key === 'Backspace' && st.wallLengthTyped) {
      st.wallLengthTyped = st.wallLengthTyped.slice(0, -1);
      return;
    }
    if (e.key === 'Enter') {
      if (st.wallLengthTyped && st._wallHoverPt) {
        const lenMm = Math.round((parseFloat(st.wallLengthTyped) || 0) * 1000);
        const last = st.wallPts[st.wallPts.length - 1];
        const dx = st._wallHoverPt.x - last.x;
        const dy = st._wallHoverPt.y - last.y;
        const d = Math.hypot(dx, dy) || 1;
        if (lenMm >= 200) {
          st.wallPts.push({
            x: Math.round(last.x + (dx / d) * lenMm),
            y: Math.round(last.y + (dy / d) * lenMm)
          });
        }
        st.wallLengthTyped = '';
        return;
      }
      finishWallDraft();
      return;
    }
  }

  if (store.isViewOnlyShareLocked()) {
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const viewKeyMap = { '1': 'front', '3': 'right', '7': 'top', '9': 'bottom', '0': 'iso' };
      if (viewKeyMap[k]) {
        e.preventDefault();
        flyViewCubeStandard(viewKeyMap[k]);
        return;
      }
      if (k === 'z') {
        enterCadZoomMode();
        return;
      }
      if (st.mode === 'zoomWin' && (k === 'e' || k === 'a')) {
        stopPlacing();
        scene3d.frameVisibleOrSelected(false, false);
        return;
      }
      if (k === 'escape') {
        if (store.floorPickerOpen) { closeFloorStackPicker3D(null); return; }
        if (!levelBarPop.classList.contains('hidden')) { closeAllMenus(); return; }
        if (popups.closeTopmost()) return;
        if (st.mode === 'zoomWin') { zoomMarquee.classList.add('hidden'); stopPlacing(); return; }
      }
    }
    return;
  }

  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); store.undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); store.redo(); return; }

  // Trượt ngang tinh chỉnh cửa sổ / cửa đi dọc trục bức tường bằng phím mũi tên ← / →
  if (
    workspaceMode === 'furnish' &&
    st.mode === 'idle' &&
    !isBuildToolActive() &&
    !e.ctrlKey &&
    !e.metaKey &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    const selNow = store.getSelectedParts();
    if (selNow.length === 1 && ['window', 'door', 'roller_door'].includes(selNow[0].shape)) {
      e.preventDefault();
      const win = selNow[0];
      const stepMm = e.shiftKey ? 500 : (e.altKey ? 25 : 100);
      const dirSign = e.key === 'ArrowRight' ? 1 : -1;
      const rad = degToRad(win.rotDeg || 0);
      const candX = Math.round(win.x + Math.cos(rad) * stepMm * dirSign);
      const candY = Math.round(win.y + Math.sin(rad) * stepMm * dirSign);
      const lvId = win.levelId || store.activeLevelId || 'lv-1';
      const wSnap = !e.altKey
        ? snapToNearestWall(candX, candY, win.w || 220, lvId, true, 480, {
            halfLenMm: (win.l || 1200) * 0.5,
            stepMm: 25
          })
        : null;
      const nextX = wSnap ? wSnap.x : candX;
      const nextY = wSnap ? wSnap.y : candY;
      const nextRot = wSnap ? wSnap.rotDeg : (win.rotDeg || 0);
      store.updatePart(win.id, { x: nextX, y: nextY, rotDeg: nextRot }, true);
      updateSelToolbar();
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); copySelected(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'c') {
    if (store.copySelectionToClipboard() > 0) {
      e.preventDefault();
      toast(t('clipboard_copied'));
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'v') {
    const pasted = store.pasteClipboardToActiveLevel();
    if (pasted.length > 0) {
      e.preventDefault();
      toast(t('clipboard_pasted'));
      updateSelToolbar();
    }
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'i') {
    e.preventDefault();
    toggleLineResourceBoard();
    return;
  }
  // Phím P: Bật nhanh Chế độ Trình chiếu
  if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'p') {
    e.preventDefault();
    setWorkspaceMode('present');
    return;
  }
  // Phím L: Vẽ đường gióng căn khoảng cách (Shift+L: Xóa đường gióng tầng hiện tại)
  if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'l') {
    e.preventDefault();
    if (e.shiftKey) {
      clearGuideLinesOnActiveLevel();
    } else if (st.mode === 'drawGuideLine') {
      exitGuideLineMode();
    } else {
      startGuideLineMode();
    }
    return;
  }

  // Phím Z kiểu AutoCAD: Z -> quét vùng; trong lúc Z bấm E -> Toàn cảnh, bấm S -> Vật chọn!
  if (k === 'z' && !e.ctrlKey && !e.metaKey) {
    enterCadZoomMode();
    return;
  }
  if (st.mode === 'zoomWin' && (k === 'e' || k === 'a')) {
    stopPlacing();
    scene3d.frameVisibleOrSelected(false, false);
    toast('🔍 Zoom toàn cảnh (Z → E)');
    return;
  }
  if (st.mode === 'zoomWin' && (k === 's' || k === 'o')) {
    stopPlacing();
    if (store.selectedIds.size) {
      scene3d.frameVisibleOrSelected(true, false);
      toast('🔍 Zoom vào vật đang chọn (Z → S)');
    } else {
      scene3d.frameVisibleOrSelected(false, false);
    }
    return;
  }

  if (k === 'escape') {
    if (st.chuteNodeDrag) { cancelChuteMove(); return; }
    if (store.floorPickerOpen) {
      closeFloorStackPicker3D(null);
      return;
    }
    if (!levelBarPop.classList.contains('hidden')) {
      closeAllMenus();
      return;
    }
    if (popups.closeTopmost()) return;
    if (st.wallPts.length) { clearBuildDrafts(); setBuildTool(buildTool); return; }
    if (st.mode === 'zoomWin') { zoomMarquee.classList.add('hidden'); stopPlacing(); return; }
    if (st.mode === 'movePart') endMove(false);
    else if (st.mode === 'placing' || st.mode === 'trayDrag') stopPlacing();
    else if (buildTool) { setBuildTool(null); return; }
    else if (store.selectedIds.size || store.selectedSlabId || store.selectedMarkingId || store.selectedPathId) {
      store.selectedIds.clear();
      store.selectedSlabId = null;
      store.selectedMarkingId = null;
      store.selectedPathId = null;
      syncBuildBarToSlab(null);
      syncBuildBarVisibility();
      store.emit('selection');
    }
    return;
  }

  if (k === 't' && !e.ctrlKey && !e.metaKey) {
    if (st.ghost && st.tpl && (st.mode === 'placing' || st.mode === 'trayDrag' || st.mode === 'movePart')) {
      e.preventDefault();
      // Nếu đang trỏ trên xe đẩy/kệ nhiều tầng, lấy số tầng thực tế để cuộn tuần hoàn Tầng 1 -> 2 -> 3
      let tierCount = 3;
      const curSup = st.candidate?.supportPartId
        ? store.factory.parts.find(x => x.id === st.candidate.supportPartId)
        : null;
      const curSupSfs = curSup ? getPartSupportSurfaces(curSup) : [];
      const auxDecksOnCur = curSupSfs.filter(s => s.kind === 'aux_conveyor_deck' && canRestOnWorkSurface(st.tpl, 'aux_conveyor_deck', s, curSup));
      const hostSup = curSup
        ? (curSupSfs.some(s => s.kind === 'rack_tier') ? curSup : getMultiTierHostInfo(curSup)?.host)
        : null;
      if (auxDecksOnCur.length >= 2) {
        tierCount = auxDecksOnCur.length;
        const curIdx = st.candidate?.deckPos === 'lower' ? 1 : 0;
        st.preferredTierIndex = (curIdx + 1) % tierCount;
      } else if (hostSup) {
        const tiers = getPartSupportSurfaces(hostSup).filter(s => s.kind === 'rack_tier' && canRestOnWorkSurface(st.tpl, 'rack_tier', s, hostSup));
        if (tiers.length >= 2) {
          tierCount = tiers.length;
          if (st.preferredTierIndex === null) {
            const curIdx = tiers.findIndex(s => Math.abs(s.topZ - (st.candidate?.z || 0)) <= 25);
            st.preferredTierIndex = curIdx >= 0 ? (curIdx + 1) % tierCount : 0;
          } else {
            st.preferredTierIndex = (st.preferredTierIndex + 1) % tierCount;
          }
        } else {
          st.preferredTierIndex = ((st.preferredTierIndex ?? -1) + 1);
        }
      } else {
        st.preferredTierIndex = ((st.preferredTierIndex ?? -1) + 1);
      }

      if (st.lastPointer) {
        const excl = st.movingId ? new Set([st.movingId, ...st.stackedFollowers.map(f => f.id)]) : new Set();
        updateCandidate(st.lastPointer.x, st.lastPointer.y, st.tpl, excl, st.lastPointer.altKey);
      }
      if (st.candidate?.supportPartId) {
        const sup = store.factory.parts.find(x => x.id === st.candidate.supportPartId);
        const matchedTier = sup ? getPartSupportSurfaces(sup).find(s => Math.abs(s.topZ - st.candidate.z) <= 20) : null;
        if (matchedTier) {
          toast(`⇅ Đang chọn ${matchedTier.tierLabel} (+${fmtM(st.candidate.z)}m)`);
        }
      }
      return;
    }
    if (st.mode === 'idle' && store.selectedIds.size === 1) {
      if (cycleSelectedPartTier()) {
        e.preventDefault();
        return;
      }
    }
  }

  if (k === 'r') {
    if (st.ghost && (st.mode === 'placing' || st.mode === 'trayDrag' || st.mode === 'movePart')) {
      st.ghostRot = (st.ghostRot + 90) % 360;
      if (st.lastPointer && st.tpl) {
        const excl = st.movingId ? new Set([st.movingId, ...st.stackedFollowers.map(f => f.id)]) : new Set();
        updateCandidate(st.lastPointer.x, st.lastPointer.y, st.tpl, excl, st.lastPointer.altKey);
      } else if (st.candidate) {
        st.candidate.rotDeg = st.ghostRot;
        st.ghost.rotation.y = -degToRad(st.ghostRot);
        const cand = { ...st.tpl, ...st.candidate, levelId: store.activeLevelId };
        const excl = st.movingId ? new Set([st.movingId, ...st.stackedFollowers.map(f => f.id)]) : new Set();
        st.blockedBy = findBlocker(cand, excl);
        setGhostValid(!st.blockedBy);
        scene3d.requestRender();
      }
    } else {
      rotateSelected();
    }
    return;
  }

  if (k === 'delete' || k === 'backspace') {
    if (workspaceMode !== 'present') deleteSelected();
    return;
  }

  // Phím tắt nhanh ViewCube (khi không đang gõ chiều dài tường): 1 Front · 3 Right · 7 Top · 9 Bot · 0 Home
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !isBuildToolActive() && !st.wallPts.length) {
    const viewKeyMap = { '1': 'front', '3': 'right', '7': 'top', '9': 'bottom', '0': 'iso' };
    if (viewKeyMap[k]) {
      e.preventDefault();
      flyViewCubeStandard(viewKeyMap[k]);
      return;
    }
  }
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (presState.walkKeys.has(k)) presState.walkKeys.delete(k);
});

// ==================== THANH TRÊN, POPOVER MENU, VÙNG AN TOÀN & MÔ PHỎNG ====================
const projectMenuPop = document.getElementById('projectMenuPop');
const optionsMenuPop = document.getElementById('optionsMenuPop');
const levelBarPop = document.getElementById('levelBar');
const simLineFilterPop = document.getElementById('simLineFilterPop');
const langMenuPop = document.getElementById('langMenuPop');

function hasOpenHudDropdown() {
  if (projectMenuPop && !projectMenuPop.classList.contains('hidden')) return true;
  if (optionsMenuPop && !optionsMenuPop.classList.contains('hidden')) return true;
  if (simLineFilterPop && !simLineFilterPop.classList.contains('hidden')) return true;
  if (langMenuPop && !langMenuPop.classList.contains('hidden')) return true;
  if (!store.floorPickerOpen && levelBarPop && !levelBarPop.classList.contains('hidden')) return true;
  const cpPop = document.getElementById('cpLineSelectPop');
  if (cpPop && !cpPop.classList.contains('hidden')) return true;
  const presPop = document.getElementById('presLinePop');
  if (presPop && !presPop.classList.contains('hidden')) return true;
  const presOptsPop = document.getElementById('presOptsPop');
  if (presOptsPop && !presOptsPop.classList.contains('hidden')) return true;
  const recPop = document.getElementById('cinemaRecordPop');
  if (recPop && !recPop.classList.contains('hidden')) return true;
  return false;
}

function closeAllMenus() {
  const hadOpen = hasOpenHudDropdown();
  projectMenuPop.classList.add('hidden');
  optionsMenuPop.classList.add('hidden');
  if (!store.floorPickerOpen) {
    levelBarPop.classList.add('hidden');
    document.getElementById('btnLevelToggle')?.classList.remove('active');
  }
  simLineFilterPop?.classList.add('hidden');
  langMenuPop?.classList.add('hidden');
  document.getElementById('cpLineSelectPop')?.classList.add('hidden');
  document.getElementById('presLinePop')?.classList.add('hidden');
  document.getElementById('presOptsPop')?.classList.add('hidden');
  document.getElementById('btnPresOptsMenu')?.classList.remove('active');
  document.getElementById('cinemaRecordPop')?.classList.add('hidden');
  document.getElementById('btnLangToggle')?.classList.remove('active');
  document.getElementById('btnSimLineFilter')?.classList.remove('open');
  if (hadOpen && typeof scene3d !== 'undefined' && scene3d) {
    scene3d.requestRender?.();
  }
}

document.getElementById('btnLangToggle')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!langMenuPop) return;
  const willOpen = langMenuPop.classList.contains('hidden');
  closeAllMenus();
  langMenuPop.classList.toggle('hidden', !willOpen);
  e.currentTarget.classList.toggle('active', willOpen);
});

// Chuyển đổi nhanh Giao diện Sáng Kem Sữa (cream) ⇄ Tối Obsidian (dark) + Đồng bộ Ánh sáng 3D
const THEME_STORAGE_KEY = 'fc_theme';
function getAppTheme() {
  const cur = document.documentElement.getAttribute('data-theme');
  return cur === 'dark' ? 'dark' : 'cream';
}
function applyAppTheme(theme, persist = true, showToastMsg = false) {
  const next = theme === 'dark' ? 'dark' : 'cream';
  document.documentElement.setAttribute('data-theme', next);
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch (_) {}
  }
  const btn = document.getElementById('btnThemeToggle');
  if (btn) {
    btn.innerHTML = iconSvg(next === 'cream' ? 'moon' : 'sun');
    btn.title = t('theme_toggle');
  }
  document.querySelectorAll('[data-theme-pick]').forEach(el => {
    el.classList.toggle('active', el.dataset.themePick === next);
  });
  if (typeof scene3d !== 'undefined' && scene3d) {
    scene3d.applyVisualTheme?.(next);
    if (scene3d.mode === 'three') scene3d.rebuildScene?.();
  }
  if (typeof syncUnderlaysTo3D === 'function') syncUnderlaysTo3D();
  if (showToastMsg) {
    toast(next === 'cream' ? `☀️ ${t('theme_cream')}` : `🌙 ${t('theme_dark')}`);
  }
}

document.getElementById('btnThemeToggle')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const next = getAppTheme() === 'cream' ? 'dark' : 'cream';
  applyAppTheme(next, true, true);
});
document.querySelectorAll('[data-theme-pick]').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyAppTheme(btn.dataset.themePick, true, true);
  });
});

document.querySelectorAll('[data-lang-pick]').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const code = btn.dataset.langPick;
    if (!code) return;
    setLang(code);
    closeAllMenus();
    toast(t('toast_lang_changed'));
  });
});

document.getElementById('btnProjectMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = projectMenuPop.classList.contains('hidden');
  closeAllMenus();
  projectMenuPop.classList.toggle('hidden', !willOpen);
});

document.getElementById('btnLevelToggle').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFloorStackPicker3D();
});

document.getElementById('btnOptionsMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = optionsMenuPop.classList.contains('hidden');
  closeAllMenus();
  optionsMenuPop.classList.toggle('hidden', !willOpen);
});

const trayDrag = {
  resetPosition: () => popups.resetPosition('tray'),
  clampToViewport: () => popups.clampAll()
};

document.getElementById('btnSimMoreKpi').addEventListener('click', (e) => {
  const bar = document.getElementById('simBar');
  const open = bar.classList.toggle('expanded');
  e.currentTarget.classList.toggle('active', open);
  const span = e.currentTarget.querySelector('span');
  if (span) span.textContent = open ? t('less') : t('more');
});

window.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.menu-anchor, #cinemaRecordPop, #btnRailRecord, #btnPresRecord, #btnMenuRecord')) {
    closeAllMenus();
  }
});

function syncGraphicsQualityUI() {
  const tier = store.graphicsQuality || (store.ecoMode ? 'eco' : 'studio');
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.graphics = tier;
  }
  const btn = document.getElementById('btnGraphicsQuality');
  if (!btn) return;
  btn.classList.toggle('active', tier !== 'eco');
  const lbl = tier === 'ultra'
    ? t('graphics_ultra')
    : tier === 'eco'
      ? t('graphics_perf')
      : t('graphics_studio');
  btn.innerHTML = `${iconSvg('spark')} <span>${lbl}</span>`;
}

function syncProductVisualStyleUI() {
  const btn = document.getElementById('btnProductVisualStyle');
  if (!btn) return;
  const stProd = store.productVisualStyle || 'pcb_psu';
  const lbl = stProd === 'pcb_smt'
    ? t('prod_visual_smt')
    : stProd === 'box_finished'
      ? t('prod_visual_box')
      : t('prod_visual_psu');
  btn.classList.toggle('active', stProd !== 'box_finished');
  btn.innerHTML = `${iconSvg('cpu')} <span>${lbl}</span>`;
}

document.getElementById('btnGraphicsQuality')?.addEventListener('click', () => {
  const cur = store.graphicsQuality || (store.ecoMode ? 'eco' : 'studio');
  const next = cur === 'studio' ? 'ultra' : cur === 'ultra' ? 'eco' : 'studio';
  store.graphicsQuality = next;
  store.ecoMode = next === 'eco';
  try { localStorage.setItem('fc_gfx_quality', next); } catch (_) {}
  syncGraphicsQualityUI();
  scene3d.applyGraphicsQuality?.();
  simEngine?._syncVisuals?.();
  const msg = next === 'ultra'
    ? '🎬 Ultra Cinema: Shadow 4K bám vùng · Trần LED phòng sạch tự ẩn · Phản chiếu Studio tối đa'
    : next === 'studio'
      ? '✨ Studio: Vật liệu PBR · Bóng đổ bám vùng ×4 · Đèn LED & Andon sống · Bo mạch PCB 3D'
      : '⚡ Nhẹ (i5): Tắt bóng đổ & linh kiện vi mô để tối ưu mượt cho xưởng 100+ chuyền';
  toast(msg);
});

document.getElementById('btnProductVisualStyle')?.addEventListener('click', () => {
  const cur = store.productVisualStyle || 'pcb_psu';
  const next = cur === 'pcb_psu' ? 'pcb_smt' : cur === 'pcb_smt' ? 'box_finished' : 'pcb_psu';
  store.productVisualStyle = next;
  try { localStorage.setItem('fc_prod_visual', next); } catch (_) {}
  syncProductVisualStyleUI();
  simEngine?.setProductVisualStyle?.(next);
  toast(next === 'pcb_psu' ? '🟢 Hiển thị: Bo mạch nguồn PCB 3D (Biến áp + Tản nhiệt + Tụ)' : next === 'pcb_smt' ? '🟩 Hiển thị: Bo mạch SMT mảnh' : '📦 Hiển thị: Hộp thành phẩm đóng gói');
});

document.getElementById('btnStudioSnapshot2K')?.addEventListener('click', () => {
  closeAllMenus();
  const dataUrl = scene3d.captureHighResStudioPng?.(2560, 1440) || scene3d.captureScreenshotDataUrl?.();
  if (!dataUrl) return;
  const a = document.createElement('a');
  a.href = dataUrl;
  const slug = String(store.factory.meta?.name || 'factory').toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'factory';
  a.download = `${slug}-studio-2k.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('📸 Đã xuất ảnh Studio 2K (2560×1440 PNG) siêu nét!');
});

syncGraphicsQualityUI();
syncProductVisualStyleUI();

document.getElementById('btnTogglePorts').addEventListener('click', (e) => {
  store.showPorts = !store.showPorts;
  e.currentTarget.classList.toggle('active', store.showPorts);
  store.emit('visibility');
  toast(store.showPorts ? '🔌 Đang hiện cổng nối snap_ports 3D' : 'Đã ẩn cổng nối 3D');
});

document.getElementById('btnTogglePinnedTray')?.addEventListener('click', () => {
  pinnedTray = !pinnedTray;
  localStorage.setItem('fc_pinned_tray', pinnedTray ? '1' : '0');
  syncTrayModeUI();
  toast(`${t('pin_catalog')}: ${pinnedTray ? 'ON' : 'OFF'}`);
});
syncTrayModeUI();

document.getElementById('btnSmartAlign').addEventListener('click', (e) => {
  store.smartAlign = !store.smartAlign;
  e.currentTarget.classList.toggle('active', store.smartAlign);
  toast(store.smartAlign
    ? 'Đã BẬT Tự động căn thẳng hàng & khoảng cách kiểu Excel/PPTX'
    : 'Đã TẮT Tự động căn hàng');
});

function syncWallVisibilityUI() {
  document.getElementById('btnCutaway')?.classList.toggle('active', Boolean(store.cutawayWalls) && !store.hideWalls);
  document.getElementById('btnToggleHideWalls')?.classList.toggle('active', Boolean(store.hideWalls));
  document.getElementById('btnPresWalls')?.classList.toggle('active', Boolean(store.hideWalls));
}

document.getElementById('btnCutaway').addEventListener('click', () => {
  if (store.hideWalls) store.hideWalls = false;
  store.cutawayWalls = !store.cutawayWalls;
  syncWallVisibilityUI();
  store.emit('visibility');
  toast(store.cutawayWalls ? t('toast_walls_low') : t('toast_walls_full'));
});

document.getElementById('btnToggleHideWalls')?.addEventListener('click', () => {
  store.hideWalls = !store.hideWalls;
  syncWallVisibilityUI();
  store.emit('visibility');
  toast(store.hideWalls ? t('toast_walls_hidden') : t('toast_walls_shown'));
});

let showFloorGrid = false;
document.getElementById('btnToggleFloorGrid')?.addEventListener('click', (e) => {
  showFloorGrid = !showFloorGrid;
  e.currentTarget.classList.toggle('active', showFloorGrid);
  scene3d.setFloorGridVisible?.(showFloorGrid);
});

// ==================== CONTROL PANEL TRUNG TÂM (LINE BALANCE · CHUYỀN · OP · MÁY · XE & KHO) ====================
const lineResBoardEl = document.getElementById('lineResourceBoard');
let activeLineResourceScope = 'ALL';
let activeControlPanelTab = 'balance'; // 'balance' | 'conveyor' | 'op' | 'machine' | 'logistics'
let cpRailCollapsed = (() => {
  try { return localStorage.getItem('fc_cp_rail_collapsed') === '1'; } catch (_) { return false; }
})();
let _lastCpLiveRenderTs = 0;

function _escRes(s) {
  return String(s ?? '').replace(/[<>&"']/g, c => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function syncCpRailState() {
  const rail = document.getElementById('cpTabRail');
  if (rail) rail.classList.toggle('collapsed', cpRailCollapsed);
  document.querySelectorAll('#cpTabRail .cp-rail-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.cpTab === activeControlPanelTab);
  });
}

function buildLineResourceRowsForExport(summary, balance = null) {
  const rows = [];
  if (balance && balance.stationCount > 0) {
    rows.push({
      group: 'Line Balance',
      name: `LBE ${balance.lbePct}% · Takt ${balance.taktSec ? balance.taktSec + 's' : '—'}`,
      qty: `${balance.theoreticalUph} UPH`,
      detail: balance.bottleneck ? `${t('cp_bottleneck_title')}: ${balance.bottleneck.code} (${balance.bottleneck.ctSec}s)` : ''
    });
  }
  for (const cv of summary.conveyors) {
    const accParts = [];
    if (cv.accessories.shelf) accParts.push(`${cv.accessories.shelf} ${getLocalizedAccRow('shelf', true)}`);
    if (cv.accessories.trough) accParts.push(`${cv.accessories.trough} ${getLocalizedAccRow('trough', true)}`);
    if (cv.accessories.lamp) accParts.push(`${cv.accessories.lamp} ${getLocalizedAccRow('lamp', true)}`);
    if (cv.accessories.sop) accParts.push(`${cv.accessories.sop} ${getLocalizedAccRow('sop', true)}`);
    rows.push({
      group: t('pres_conveyors'),
      name: cv.name,
      qty: cv.isUnitOnly ? t('cp_export_unit_set', { n: cv.count }) : `${cv.totalMeters.toFixed(1)} m`,
      detail: `${t('cp_export_seg', { n: cv.count })}${accParts.length ? ' · ' + accParts.join(', ') : ''}`
    });
  }
  if (summary.operators.total > 0) {
    const r = summary.operators.byRole;
    const roleDesc = [
      r.input ? `${t('role_input')}: ${r.input}` : null,
      r.station ? `${t('role_station')}: ${r.station}` : null,
      r.test ? `${t('role_test')}: ${r.test}` : null,
      r.output ? `${t('role_output')}: ${r.output}` : null,
      r.packing ? `${t('role_packing')}: ${r.packing}` : null
    ].filter(Boolean).join(' · ');
    rows.push({
      group: `${t('operators')} (OP)`,
      name: t('cp_export_total_op'),
      qty: `${summary.operators.total} OP`,
      detail: roleDesc
    });
  }
  for (const m of summary.machines) {
    rows.push({
      group: t('cp_export_mch_group'),
      name: m.name,
      qty: `×${m.count}`,
      detail: m.roofLabels.length ? `${t('roof_label')}: ${m.roofLabels.join(', ')}` : ''
    });
  }
  for (const w of summary.workstations) {
    rows.push({ group: t('cp_export_ws_group'), name: w.name, qty: `×${w.count}`, detail: '' });
  }
  for (const v of summary.vehicles) {
    rows.push({ group: t('cp_export_veh_group'), name: v.name, qty: `×${v.count}`, detail: '' });
  }
  for (const c of summary.containers) {
    rows.push({
      group: t('cp_export_cnt_group'),
      name: c.name,
      qty: `×${c.count}`,
      detail: c.totalCapacity > 0 ? t('cp_export_total_cap', { n: c.totalCapacity }) : ''
    });
  }
  return rows;
}

function renderCpLineDropdownList(lineTabs) {
  const tabsEl = document.getElementById('lineResTabs');
  if (!tabsEl) return;
  const q = String(document.getElementById('inpCpLineSearch')?.value || '').trim().toLowerCase();
  const filtered = q
    ? lineTabs.filter(tb => String(tb.label || '').toLowerCase().includes(q) || String(tb.code || '').toLowerCase().includes(q))
    : lineTabs;
  if (!filtered.length) {
    tabsEl.innerHTML = `<div class="lr-empty" style="padding:10px">${_escRes(t('no_matching_line'))}</div>`;
    return;
  }
  tabsEl.innerHTML = filtered.map(tb => {
    const uphTag = tb.targetUph > 0 ? ` · ${tb.targetUph}/h` : '';
    return `
      <button type="button" class="cp-line-opt${tb.key === activeLineResourceScope ? ' active' : ''}" data-res-scope="${_escRes(tb.key)}">
        <span>${_escRes(tb.label)}</span>
        <small>${tb.count}${uphTag}</small>
      </button>
    `;
  }).join('');
}

let _cpPointerHeld = false;
if (lineResBoardEl) {
  lineResBoardEl.addEventListener('pointerdown', () => { _cpPointerHeld = true; }, true);
  window.addEventListener('pointerup', () => { _cpPointerHeld = false; }, true);
  window.addEventListener('pointercancel', () => { _cpPointerHeld = false; }, true);
}

function renderLineResourceBoard(simMetrics = null, isLiveTick = false) {
  if (!lineResBoardEl || lineResBoardEl.classList.contains('hidden')) return;
  if (isLiveTick) {
    if (_cpPointerHeld) return;
    if (activeControlPanelTab === 'conveyor' || activeControlPanelTab === 'machine') return;
    const activeEl = document.activeElement;
    if (activeEl && lineResBoardEl.contains(activeEl) && /^(INPUT|SELECT|TEXTAREA)$/.test(activeEl.tagName)) {
      return;
    }
    const now = performance.now();
    if (now - _lastCpLiveRenderTs < 420) return;
    _lastCpLiveRenderTs = now;
  }

  const parts = store.factory.parts || [];
  const markings = store.factory.floorMarkings || [];
  const summary = computeLineResourceSummary(parts, markings, activeLineResourceScope);
  if (!summary.lineTabs.some(tb => tb.key === activeLineResourceScope)) {
    activeLineResourceScope = 'ALL';
  }
  const balance = computeLineBalanceData(parts, markings, activeLineResourceScope, summary);
  const activeTabInfo = summary.lineTabs.find(tb => tb.key === activeLineResourceScope) || summary.lineTabs[0];
  const metrics = simMetrics || (typeof simEngine !== 'undefined' ? simEngine.getMetrics() : null);
  const report = metrics?.report || null;

  const isSingleLine = activeLineResourceScope !== 'ALL' && activeLineResourceScope !== '__OUTSIDE__';
  const titleEl = document.getElementById('lblLineResTitle');
  if (titleEl) titleEl.textContent = t('control_panel');
  const subEl = document.getElementById('lblLineResSub');
  if (subEl) {
    const uphSub = balance.targetUph > 0 ? ` · UPH ${balance.targetUph} (Takt ${balance.taktSec}s)` : '';
    subEl.textContent = `${activeTabInfo?.label || t('all_factory')}${uphSub}`;
  }
  const selLblEl = document.getElementById('lblCpLineSelect');
  if (selLblEl) selLblEl.textContent = activeTabInfo?.label || t('all_factory');

  renderCpLineDropdownList(summary.lineTabs);
  syncCpRailState();

  const setBadge = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setBadge('cpBadgeBalance', balance.stationCount > 0 ? `${Math.round(balance.lbePct)}%` : '—');
  setBadge('cpBadgeConveyor', `${summary.totals.totalConveyorMeters.toFixed(1)}m`);
  setBadge('cpBadgeOp', String(summary.totals.totalOperators));
  setBadge('cpBadgeMachine', String(summary.totals.totalMachines));
  setBadge('cpBadgeLogistics', String(summary.totals.totalVehicles + summary.totals.totalContainers));

  const heroEl = document.getElementById('lineResHero');
  if (heroEl) {
    const lbeClass = balance.stationCount === 0 ? '' : (balance.lbePct >= 85 ? 'ok' : (balance.lbePct >= 70 ? 'accent' : 'warn'));
    const bnTxt = balance.bottleneck ? `${balance.bottleneck.code} (${balance.bottleneck.ctSec}s)` : '—';
    const liveUph = metrics?.running || (metrics?.completed > 0) ? `${metrics.throughputPerHour || 0}` : null;
    const uphDisplay = liveUph !== null ? `${liveUph} / ${balance.theoreticalUph}` : `${balance.theoreticalUph || 0}`;
    const uphCtrlHtml = isSingleLine
      ? `<div class="cp-uph-edit-row">
           <input type="number" id="inpCpTargetUph" class="cp-uph-inp" min="0" max="7200" step="10" value="${balance.targetUph || ''}" placeholder="UPH" title="${_escRes(t('cp_uph_inp_title'))}" />
           <button type="button" id="btnCpSyncUph" class="cp-sync-uph-btn" title="${_escRes(t('cp_sync_uph_title'))}">↻ Takt</button>
         </div>
         <div class="cp-takt-sub">${balance.taktSec ? `Takt: ${balance.taktSec}s/${t('pcs')}` : _escRes(t('cp_no_uph_set'))}</div>`
      : `<b>${balance.targetUph > 0 ? `${balance.targetUph} /h` : _escRes(t('cp_per_line'))}</b>
         <div class="cp-takt-sub">${balance.taktSec ? `Takt: ${balance.taktSec}s/${t('pcs')}` : _escRes(t('cp_pick_line_uph'))}</div>`;

    heroEl.innerHTML = `
      <div class="cp-kpi accent">
        <small>${_escRes(t('target_uph'))}</small>
        ${uphCtrlHtml}
      </div>
      <div class="cp-kpi ${lbeClass}">
        <small>${_escRes(t('cp_lbe_title'))}</small>
        <b>${balance.stationCount > 0 ? `${balance.lbePct.toFixed(1)}%` : '—'}</b>
        <div class="cp-takt-sub">${_escRes(t('cp_stations_avg', { n: balance.stationCount, avg: balance.avgCtSec }))}</div>
      </div>
      <div class="cp-kpi">
        <small>${_escRes(liveUph !== null ? t('cp_uph_live_theo') : t('cp_uph_theo'))}</small>
        <b>${_escRes(uphDisplay)} /h</b>
        <div class="cp-takt-sub">${summary.totals.totalConveyorMeters.toFixed(1)}m · ${summary.totals.totalOperators} OP</div>
      </div>
      <div class="cp-kpi ${balance.bottleneck?.overTakt ? 'warn' : ''}">
        <small>${_escRes(t('cp_bottleneck_title'))}</small>
        <b>${_escRes(bnTxt)}</b>
        <div class="cp-takt-sub">${_escRes(balance.bottleneck?.overTakt ? t('cp_over_takt') : (balance.bottleneck ? t('cp_within_takt') : t('cp_no_station_yet')))}</div>
      </div>
    `;
  }

  const bodyEl = document.getElementById('lineResBody');
  if (!bodyEl) return;

  const scopedSim = (() => {
    if (!report) return null;
    if (isSingleLine && report.byLine) {
      const exactKey = Object.keys(report.byLine).find(k => normalizeLabelKey(k) === normalizeLabelKey(activeLineResourceScope));
      if (exactKey) return report.byLine[exactKey];
    }
    return { summary: report.summary, stations: report.stations, containers: report.containers };
  })();

  if (activeControlPanelTab === 'balance') {
    const maxScale = Math.max(balance.maxCtSec || 1, balance.taktSec || 0, 1) * 1.15;
    const taktPct = balance.taktSec ? Math.min(96, Math.max(6, (balance.taktSec / maxScale) * 100)) : null;
    const yzBars = balance.stations.length
      ? balance.stations.map(st => {
          const hPct = Math.max(6, Math.min(100, Math.round((st.ctSec / maxScale) * 100)));
          const cls = `cp-yz-col${st.kind === 'machine' ? ' is-machine' : ''}${st.isBottleneck ? ' bottleneck' : ''}`;
          const tip = `${st.code} · ${st.name} · C.T ${st.ctSec}s (${st.rawCtSec}s · ${st.effPct}%) [${st.manualCycleTime ? t('cp_src_manual') : t('cp_src_uph')}]`;
          return `
            <div class="${cls}" data-cp-focus-id="${_escRes(st.partId)}" title="${_escRes(tip)}" style="cursor:pointer">
              <span class="cp-yz-val">${st.ctSec}s</span>
              <div class="cp-yz-bar" style="height:${hPct}%"></div>
              <span class="cp-yz-lbl">${_escRes(st.code)}</span>
            </div>
          `;
        }).join('')
      : `<div class="lr-empty" style="width:100%">${_escRes(t('cp_yamazumi_empty'))}</div>`;

    const taktLineHtml = taktPct !== null
      ? `<div class="cp-yz-takt-line" style="bottom:calc(24px + ${(taktPct * 0.72).toFixed(1)}%)"><span class="cp-yz-takt-tag">Takt ${balance.taktSec}s</span></div>`
      : '';

    const sSum = scopedSim?.summary || { inputTotal: 0, testTotal: 0, ngTotal: 0, outputTotal: 0, jigsReleased: 0 };
    const sOee = sSum.oee || metrics?.oee || { availabilityPct: 100, performancePct: 0, qualityPct: 100, oeePct: 0 };
    const simCfg = metrics?.simConfig || simEngine.getSimConfig?.() || { stochasticMode: false, ctCvPct: 0, seed: 42, warmupSec: 0, breakEnabled: false };
    const wInfo = metrics?.warmup || { enabled: false, active: false, completed: false, warmupSec: 0 };
    const ff = metrics?.fastForward || { active: false, progressPct: 0 };
    const simStateTxt = ff.active
      ? t('ie_ff_running', { pct: ff.progressPct || 0 })
      : (metrics?.running
          ? t('cp_sim_running', { t: metrics.simTime.toFixed(1) })
          : (metrics?.simTime > 0 ? t('cp_sim_paused', { t: metrics.simTime.toFixed(1) }) : t('cp_sim_ready')));
    const warmupPill = wInfo.enabled
      ? `<span class="cp-ie-pill ${wInfo.active ? 'warn' : 'ok'}">${_escRes(wInfo.active ? t('ie_warmup_active') : t('ie_warmup_steady'))}</span>`
      : '';

    const ieControlsHtml = `
      <div class="cp-yamazumi-card cp-ie-card">
        <div class="cp-card-head">
          <span>${_escRes(t('ie_sim_engine_title'))} ${warmupPill}</span>
          <div class="cp-ff-group">
            ${ff.active
              ? `<span class="cp-ff-prog">${_escRes(t('ie_ff_running', { pct: ff.progressPct || 0 }))}</span>
                 <button type="button" class="cp-ff-btn cancel" data-cp-ff-cancel="1">${_escRes(t('ie_ff_cancel'))}</button>`
              : `<button type="button" class="cp-ff-btn" data-cp-ff="600">⏩ ${_escRes(t('ie_ff_10m'))}</button>
                 <button type="button" class="cp-ff-btn" data-cp-ff="3600">⏩ ${_escRes(t('ie_ff_1h'))}</button>
                 <button type="button" class="cp-ff-btn primary" data-cp-ff="28800">⏩ ${_escRes(t('ie_ff_8h'))}</button>`}
          </div>
        </div>
        <div class="cp-ie-cfg-row">
          <label class="cp-ie-field">
            <span>${_escRes(t('ie_warmup_lbl'))}</span>
            <select class="cp-edit-sel" data-cp-simcfg="warmupSec">
              <option value="0"${simCfg.warmupSec === 0 ? ' selected' : ''}>0s</option>
              <option value="60"${simCfg.warmupSec === 60 ? ' selected' : ''}>60s</option>
              <option value="120"${simCfg.warmupSec === 120 ? ' selected' : ''}>120s</option>
              <option value="300"${simCfg.warmupSec === 300 ? ' selected' : ''}>300s</option>
            </select>
          </label>
          <label class="cp-ie-check">
            <input type="checkbox" data-cp-simcfg="stochasticMode"${simCfg.stochasticMode ? ' checked' : ''} />
            <span>${_escRes(t('ie_stoch_lbl'))}</span>
          </label>
          <label class="cp-ie-field">
            <span>${_escRes(t('ie_cv_lbl'))}</span>
            <input type="number" class="cp-edit-inp xs" data-cp-simcfg="ctCvPct" min="0" max="45" step="1" value="${simCfg.ctCvPct || (simCfg.stochasticMode ? 12 : 0)}" />
          </label>
          <label class="cp-ie-field">
            <span>${_escRes(t('ie_seed_lbl'))}</span>
            <input type="number" class="cp-edit-inp xs" data-cp-simcfg="seed" min="1" max="99999" step="1" value="${simCfg.seed || 42}" />
          </label>
          <label class="cp-ie-check">
            <input type="checkbox" data-cp-simcfg="breakEnabled"${simCfg.breakEnabled ? ' checked' : ''} />
            <span>${_escRes(t('ie_break_lbl'))}</span>
          </label>
        </div>
      </div>
    `;

    const prodHtml = `
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_sim_output_title', { scope: activeTabInfo?.label || t('all_factory') }))}</span>
          <small>${_escRes(simStateTxt)}</small>
        </div>
        <div class="cp-prod-mini-grid">
          <div class="cp-prod-cell"><small>Input</small><b>${sSum.inputTotal || 0}</b></div>
          <div class="cp-prod-cell"><small>Test</small><b>${sSum.testTotal || 0}</b></div>
          <div class="cp-prod-cell ng"><small>NG</small><b>${sSum.ngTotal || 0}</b></div>
          <div class="cp-prod-cell ok"><small>Output OK</small><b>${sSum.outputTotal || 0}</b></div>
          <div class="cp-prod-cell"><small>Jig</small><b>${sSum.jigsReleased || 0}</b></div>
        </div>
        <div class="cp-oee-strip">
          <div class="cp-oee-main"><small>OEE</small><b>${sOee.oeePct.toFixed(1)}%</b></div>
          <div class="cp-oee-part"><small>${_escRes(t('ie_oee_avail'))}</small><b>${sOee.availabilityPct.toFixed(1)}%</b></div>
          <div class="cp-oee-part"><small>${_escRes(t('ie_oee_perf'))}</small><b>${sOee.performancePct.toFixed(1)}%</b></div>
          <div class="cp-oee-part"><small>${_escRes(t('ie_oee_qual'))}</small><b>${sOee.qualityPct.toFixed(1)}%</b></div>
        </div>
      </div>
    `;

    const trackedStations = (scopedSim?.stations || []).filter(s => s.statePct);
    const rcLabelMap = {
      busy: t('ie_rc_busy'),
      starved: t('ie_rc_starved'),
      blocked: t('ie_rc_blocked'),
      down: t('ie_rc_down')
    };
    const stateRowsHtml = trackedStations.length
      ? trackedStations.map(st => {
          const sp = st.statePct;
          const rc = st.rootCause || 'busy';
          const tip = `${st.code}: ${t('ie_st_work')} ${sp.work}% · ${t('ie_st_walk')} ${sp.walk}% · ${t('ie_st_starved')} ${sp.starved}% · ${t('ie_st_blocked')} ${sp.blocked}% · ${t('ie_st_down')} ${sp.down}%`;
          return `
            <div class="cp-state-row" data-cp-focus-id="${_escRes(st.id)}" title="${_escRes(tip)}">
              <span class="cp-state-code">${_escRes(st.code)}</span>
              <div class="cp-state-bar">
                ${sp.work > 0 ? `<i class="seg work" style="width:${sp.work}%"></i>` : ''}
                ${sp.walk > 0 ? `<i class="seg walk" style="width:${sp.walk}%"></i>` : ''}
                ${sp.starved > 0 ? `<i class="seg starved" style="width:${sp.starved}%"></i>` : ''}
                ${sp.blocked > 0 ? `<i class="seg blocked" style="width:${sp.blocked}%"></i>` : ''}
                ${sp.down > 0 ? `<i class="seg down" style="width:${sp.down}%"></i>` : ''}
              </div>
              <span class="cp-state-num">${st.count || 0}</span>
              <span class="cp-state-rc ${rc}">${_escRes(rcLabelMap[rc] || rc)}</span>
            </div>
          `;
        }).join('')
      : `<div class="lr-empty">${_escRes(t('cp_sim_ready'))}</div>`;

    const stateBreakdownHtml = `
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('ie_state_title'))}</span>
          <small>${_escRes(t('ie_state_sub'))}</small>
        </div>
        <div class="cp-state-legend">
          <span><i class="dot work"></i>${_escRes(t('ie_st_work'))}</span>
          <span><i class="dot walk"></i>${_escRes(t('ie_st_walk'))}</span>
          <span><i class="dot starved"></i>${_escRes(t('ie_st_starved'))}</span>
          <span><i class="dot blocked"></i>${_escRes(t('ie_st_blocked'))}</span>
          <span><i class="dot down"></i>${_escRes(t('ie_st_down'))}</span>
        </div>
        <div class="cp-state-list">${stateRowsHtml}</div>
      </div>
    `;

    const resOverview = `
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_res_overview'))}</span>
          <small>${_escRes(t('cp_items_count', { n: summary.totals.totalParts }))}</small>
        </div>
        <div class="lr-op-pills">
          <span class="lr-op-pill">${_escRes(t('pres_conveyors'))}: ${summary.totals.totalConveyorMeters.toFixed(1)} m</span>
          <span class="lr-op-pill">OP: ${summary.totals.totalOperators}</span>
          <span class="lr-op-pill">${_escRes(t('tab_machine'))}: ${summary.totals.totalMachines}</span>
          <span class="lr-op-pill">${_escRes(t('cp_benches_chairs'))}: ${summary.totals.totalWorkstations}</span>
          <span class="lr-op-pill">${_escRes(t('cp_vehicles_short'))}: ${summary.totals.totalVehicles}</span>
          <span class="lr-op-pill">${_escRes(t('cp_pallets_bins'))}: ${summary.totals.totalContainers}</span>
        </div>
      </div>
    `;

    bodyEl.innerHTML = `
      ${ieControlsHtml}
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_yamazumi_title'))}</span>
          <small>${_escRes(t('cp_yamazumi_sub'))}</small>
        </div>
        <div class="cp-yz-chart">${taktLineHtml}${yzBars}</div>
      </div>
      ${prodHtml}
      ${stateBreakdownHtml}
      ${resOverview}
    `;
    return;
  }

  if (activeControlPanelTab === 'conveyor') {
    const groupChips = summary.conveyors.map(cv =>
      `<span class="lr-op-pill">${_escRes(cv.name)}: <b>${cv.isUnitOnly ? `×${cv.count}` : `${cv.totalMeters.toFixed(1)}m`}</b> (${cv.count})</span>`
    ).join('');
    const rowsHtml = balance.conveyorParts.length
      ? balance.conveyorParts.map(p => {
          const isFixed = isFixedNonStretchConveyor(p) || isCurvedConveyorPart(p);
          const lenM = (Number(p.l || 1000) * 0.001).toFixed(2).replace(/\.?0+$/, '');
          const effSpec = getConveyorPitchSpec(p, getEffectiveContract(p)?.traits);
          const spd = Number(effSpec.speedM_s ?? p.speedM_s ?? 0.35).toFixed(2).replace(/\.?0+$/, '');
          const isManual = isManualPushConveyor(p);
          const acc = p.accessories || {};
          const accList = [
            acc.shelf?.left || acc.shelf?.right ? getLocalizedAccRow('shelf', true) : '',
            acc.trough?.left || acc.trough?.right ? getLocalizedAccRow('trough', true) : '',
            acc.lamp?.on ? getLocalizedAccRow('lamp', true) : '',
            acc.endSensor?.on ? getLocalizedAccRow('endSensor', true) : ''
          ].filter(Boolean).join(', ') || '—';
          const dispName = p.roofLabel || getLocalizedAssetName(p, false) || p.name || t('pres_conveyors');
          return `
            <tr>
              <td><button type="button" class="cp-mode-pill" data-cp-focus-id="${_escRes(p.id)}" title="${_escRes(t('cp_focus_3d'))}">${_escRes(dispName)}</button></td>
              <td><input type="number" class="cp-edit-inp" data-cp-part="${_escRes(p.id)}" data-cp-field="l_m" min="0.4" max="30" step="0.1" value="${lenM}" ${isFixed ? `disabled title="${_escRes(t('cp_conv_fixed_tip'))}"` : ''} /></td>
              <td>${isManual ? `<span class="cp-takt-sub">${_escRes(t('cp_manual_push'))}</span>` : `<input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="speedM_s" min="0.05" max="3" step="0.05" value="${spd}" />`}</td>
              <td><span class="cp-takt-sub">${_escRes(accList)}</span></td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="4" class="lr-empty">${_escRes(t('cp_conv_empty'))}</td></tr>`;

    bodyEl.innerHTML = `
      ${groupChips ? `<div class="lr-op-pills">${groupChips}</div>` : ''}
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_conv_edit_title'))}</span>
          <small>${_escRes(t('cp_conv_total', { m: summary.totals.totalConveyorMeters.toFixed(1), n: balance.conveyorParts.length }))}</small>
        </div>
        <table class="cp-table">
          <thead><tr><th>${_escRes(t('cp_col_conv'))}</th><th>${_escRes(t('cp_col_len_m'))}</th><th>${_escRes(t('cp_col_speed'))}</th><th>${_escRes(t('cp_col_acc'))}</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (activeControlPanelTab === 'op') {
    const r = summary.operators.byRole;
    const rolePills = [
      r.input ? `<span class="lr-op-pill">${_escRes(t('role_input'))} ×${r.input}</span>` : '',
      r.station ? `<span class="lr-op-pill">${_escRes(t('role_station'))} ×${r.station}</span>` : '',
      r.test ? `<span class="lr-op-pill">${_escRes(t('role_test'))} ×${r.test}</span>` : '',
      r.output ? `<span class="lr-op-pill">${_escRes(t('role_output'))} ×${r.output}</span>` : '',
      r.packing ? `<span class="lr-op-pill">${_escRes(t('role_packing'))} ×${r.packing}</span>` : ''
    ].filter(Boolean).join('');

    const simOpById = new Map();
    if (typeof simEngine !== 'undefined' && Array.isArray(simEngine.operators)) {
      for (const o of simEngine.operators) simOpById.set(o.part.id, o);
    }

    const rowsHtml = balance.operatorParts.length
      ? balance.operatorParts.map(p => {
          const role = p.opRole || 'station';
          const code = String(p.stationCode || '').trim();
          const ct = Number(p.cycleTimeSec || 5);
          const eff = Number(p.efficiencyPct ?? 100);
          const isMan = Boolean(p.manualCycleTime);
          const liveDone = simOpById.get(p.id)?.opDone || 0;
          return `
            <tr>
              <td>
                <input type="text" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="stationCode" value="${_escRes(code)}" placeholder="A1" />
              </td>
              <td>
                <select class="cp-edit-sel" data-cp-part="${_escRes(p.id)}" data-cp-field="opRole">
                  <option value="input"${role === 'input' ? ' selected' : ''}>${_escRes(t('role_input'))}</option>
                  <option value="station"${role === 'station' ? ' selected' : ''}>${_escRes(t('role_station'))}</option>
                  <option value="test"${role === 'test' ? ' selected' : ''}>${_escRes(t('role_test'))}</option>
                  <option value="output"${role === 'output' ? ' selected' : ''}>${_escRes(t('role_output'))}</option>
                  <option value="packing"${role === 'packing' ? ' selected' : ''}>${_escRes(t('role_packing'))}</option>
                </select>
              </td>
              <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="cycleTimeSec" min="0.2" max="600" step="0.5" value="${ct}" /></td>
              <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="efficiencyPct" min="20" max="150" step="5" value="${eff}" /></td>
              <td>
                <button type="button" class="cp-mode-pill${isMan ? ' manual' : ''}" data-cp-toggle-manual="${_escRes(p.id)}" title="${_escRes(t('cp_src_toggle_tip'))}">${_escRes(isMan ? t('cp_src_manual') : t('cp_src_uph'))}</button>
              </td>
              <td><button type="button" class="cp-mode-pill" data-cp-focus-id="${_escRes(p.id)}">${liveDone} ${_escRes(t('pcs'))}</button></td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="6" class="lr-empty">${_escRes(t('cp_op_empty'))}</td></tr>`;

    bodyEl.innerHTML = `
      ${rolePills ? `<div class="lr-op-pills">${rolePills}</div>` : ''}
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_op_table_title'))}</span>
          <small>${_escRes(t('cp_op_table_sub', { n: balance.operatorParts.length }))}</small>
        </div>
        <table class="cp-table">
          <thead><tr><th>${_escRes(t('cp_col_code'))}</th><th>${_escRes(t('cp_col_role'))}</th><th>${_escRes(t('cp_col_ct'))}</th><th>${_escRes(t('cp_col_eff'))}</th><th>${_escRes(t('cp_col_ct_src'))}</th><th>${_escRes(t('cp_col_qty'))}</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (activeControlPanelTab === 'machine') {
    const rowsHtml = balance.machineParts.length
      ? balance.machineParts.map(p => {
          const testLike = /TEST|AOI|ICT|FCT|XRAY|INSPECT|CHECKWEIGH|BURNIN|QC_MICROSCOPE/i.test(`${p.assetId || ''} ${p.name || ''}`);
          const ctVal = testLike ? Number(p.testTimeSec ?? p.cycleTimeSec ?? 3) : Number(p.cycleTimeSec ?? 4);
          const mode = p.machineMode || 'auto';
          const fail = Number(p.failRatePct ?? 0);
          const eff = Number(p.efficiencyPct ?? 100);
          const mtbf = Number(p.mtbfMin ?? 0);
          const mttr = Number(p.mttrSec ?? 0);
          const isMan = Boolean(p.manualCycleTime);
          const dispName = p.roofLabel || p.testCode || getLocalizedAssetName(p, false) || p.name || t('tab_machine');
          return `
            <tr>
              <td><button type="button" class="cp-mode-pill" data-cp-focus-id="${_escRes(p.id)}">${_escRes(dispName)}</button></td>
              <td>
                <select class="cp-edit-sel" data-cp-part="${_escRes(p.id)}" data-cp-field="machineMode">
                  <option value="auto"${mode === 'auto' ? ' selected' : ''}>${_escRes(t('mch_mode_auto'))}</option>
                  <option value="inline"${mode === 'inline' ? ' selected' : ''}>Inline</option>
                  <option value="offline"${mode === 'offline' ? ' selected' : ''}>Offline</option>
                </select>
              </td>
              <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="${testLike ? 'testTimeSec' : 'cycleTimeSec'}" min="0.2" max="600" step="0.5" value="${ctVal}" /></td>
              <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="failRatePct" min="0" max="100" step="1" value="${fail}" /></td>
              <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(p.id)}" data-cp-field="efficiencyPct" min="20" max="150" step="5" value="${eff}" /></td>
              <td><input type="number" class="cp-edit-inp xs" data-cp-part="${_escRes(p.id)}" data-cp-field="mtbfMin" min="0" max="9999" step="5" value="${mtbf}" /></td>
              <td><input type="number" class="cp-edit-inp xs" data-cp-part="${_escRes(p.id)}" data-cp-field="mttrSec" min="0" max="3600" step="5" value="${mttr}" /></td>
              <td>
                <button type="button" class="cp-mode-pill${isMan ? ' manual' : ''}" data-cp-toggle-manual="${_escRes(p.id)}">${_escRes(isMan ? t('cp_src_manual') : t('cp_src_uph'))}</button>
              </td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="8" class="lr-empty">${_escRes(t('cp_mch_empty'))}</td></tr>`;

    bodyEl.innerHTML = `
      <div class="cp-yamazumi-card">
        <div class="cp-card-head">
          <span>${_escRes(t('cp_mch_table_title'))}</span>
          <small>${_escRes(t('cp_mch_count', { n: balance.machineParts.length }))}</small>
        </div>
        <table class="cp-table">
          <thead><tr><th>${_escRes(t('cp_col_mch'))}</th><th>${_escRes(t('cp_col_mode'))}</th><th>${_escRes(t('cp_col_ct'))}</th><th>${_escRes(t('cp_col_fail'))}</th><th>${_escRes(t('cp_col_eff'))}</th><th>${_escRes(t('cp_col_mtbf'))}</th><th>${_escRes(t('cp_col_mttr'))}</th><th>${_escRes(t('cp_col_src'))}</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  // Tab: logistics
  const fl = report?.fleet || { vehicleCount: balance.vehicleParts.length, recommendedVehicles: balance.vehicleParts.length, avgFleetUtilPct: 0, maxWaitSec: 0, avgWaitSec: 0, demandTripsPerHour: 0, vehicles: [] };
  const shortage = fl.recommendedVehicles > fl.vehicleCount;
  const partById = new Map((store.factory?.parts || []).map(pt => [pt.id, pt]));
  const vehRows = fl.vehicles?.length
    ? fl.vehicles.map(v => {
      const vp = partById.get(v.id);
      const dispName = (vp ? getLocalizedAssetName(vp, false) : '') || v.name || t('cp_export_veh_group');
      return `
      <tr>
        <td><b>${_escRes(v.label)}</b></td>
        <td>${_escRes(dispName)}</td>
        <td>${v.speedM_s} m/s</td>
        <td>${v.trips} ${_escRes(t('prod_trips'))} · ${v.distanceM}m</td>
        <td>${v.utilizationPct}% · ${_escRes(localizeSimStatus(v.status))}</td>
      </tr>
    `;
    }).join('')
    : (balance.vehicleParts.length
      ? balance.vehicleParts.map(vp => `
        <tr>
          <td><button type="button" class="cp-mode-pill" data-cp-focus-id="${_escRes(vp.id)}">${_escRes(vp.flowLabel || vp.stationCode || 'V')}</button></td>
          <td>${_escRes(getLocalizedAssetName(vp, false) || vp.name || t('cp_export_veh_group'))}</td>
          <td><input type="number" class="cp-edit-inp sm" data-cp-part="${_escRes(vp.id)}" data-cp-field="vehSpeedM_s" min="0.2" max="8" step="0.1" value="${Number(vp.vehSpeedM_s ?? 1.2)}" /></td>
          <td colspan="2" class="cp-takt-sub">${_escRes(t('cp_veh_ready_sim'))}</td>
        </tr>
      `).join('')
      : `<tr><td colspan="5" class="lr-empty">${_escRes(t('prod_no_vehicle'))}</td></tr>`);

  const liveContainers = scopedSim?.containers || [];
  const cntRows = liveContainers.length
    ? liveContainers.map(c => {
      const cp = partById.get(c.id);
      const dispName = (cp ? getLocalizedAssetName(cp, false) : '') || c.name || t('cp_pallets_bins');
      return `
      <tr>
        <td><span class="pb-tag ${c.role === 'jig' ? 'jig' : ''}">${c.role === 'input' ? 'IN' : c.role === 'output' ? 'OUT' : c.role === 'jig' ? 'JIG' : _escRes(t('cp_storage_tag'))}</span></td>
        <td>${_escRes(dispName)}</td>
        <td><b>${_escRes(localizeSimStatus(c.status))}</b>${c.batches ? ` (${c.batches} ${_escRes(t('prod_batches'))})` : ''}</td>
      </tr>
    `;
    }).join('')
    : (balance.containerParts.length
      ? balance.containerParts.map(cp => `
        <tr>
          <td><button type="button" class="cp-mode-pill" data-cp-focus-id="${_escRes(cp.id)}">${_escRes(cp.flowLabel || t('cp_storage_tag'))}</button></td>
          <td>${_escRes(getLocalizedAssetName(cp, false) || cp.name || t('cp_pallets_bins'))}</td>
          <td>${_escRes(t('capacity'))}: ${Number(cp.capacity || getDefaultContainerCapacity(cp) || 0)} ${_escRes(t('pcs'))}</td>
        </tr>
      `).join('')
      : `<tr><td colspan="3" class="lr-empty">${_escRes(t('prod_no_container'))}</td></tr>`);

  bodyEl.innerHTML = `
    <div class="cp-yamazumi-card">
      <div class="cp-card-head">
        <span>${_escRes(t('cp_fleet_title'))}</span>
        <small>${fl.vehicleCount} / ${fl.recommendedVehicles} ${_escRes(t('prod_veh_unit'))}${shortage ? ` · ${_escRes(t('cp_fleet_shortage'))}` : ''}</small>
      </div>
      <div class="cp-prod-mini-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:8px">
        <div class="cp-prod-cell ${shortage ? 'ng' : 'ok'}"><small>${_escRes(t('prod_fleet_have_need'))}</small><b>${fl.vehicleCount} / ${fl.recommendedVehicles}</b></div>
        <div class="cp-prod-cell"><small>${_escRes(t('prod_fleet_util'))}</small><b>${fl.avgFleetUtilPct}% · ${fl.demandTripsPerHour || 0}/h</b></div>
        <div class="cp-prod-cell ${fl.maxWaitSec > 15 ? 'ng' : ''}"><small>${_escRes(t('prod_fleet_wait'))}</small><b>${fl.maxWaitSec}s</b></div>
      </div>
      <table class="cp-table">
        <thead><tr><th>${_escRes(t('cp_col_code'))}</th><th>${_escRes(t('cp_col_veh_type'))}</th><th>${_escRes(t('speed'))}</th><th>${_escRes(t('cp_col_veh_ops'))}</th><th>${_escRes(t('cp_col_status'))}</th></tr></thead>
        <tbody>${vehRows}</tbody>
      </table>
    </div>
    <div class="cp-yamazumi-card">
      <div class="cp-card-head">
        <span>${_escRes(t('cp_cnt_title'))}</span>
        <small>${_escRes(t('cp_cnt_count', { n: liveContainers.length || balance.containerParts.length }))}</small>
      </div>
      <table class="cp-table">
        <thead><tr><th>${_escRes(t('cp_col_kind'))}</th><th>${_escRes(t('cp_col_name'))}</th><th>${_escRes(t('cp_col_fill_status'))}</th></tr></thead>
        <tbody>${cntRows}</tbody>
      </table>
    </div>
  `;
}

function toggleLineResourceBoard(forceOpen = null, scopeKey = null) {
  if (!lineResBoardEl) return;
  const willOpen = forceOpen !== null ? forceOpen : lineResBoardEl.classList.contains('hidden');
  if (willOpen && !guardNotViewOnlyShare()) return;
  if (scopeKey) activeLineResourceScope = scopeKey;
  else if (willOpen && simEngine?.activeLineKeys instanceof Set && simEngine.activeLineKeys.size === 1) {
    activeLineResourceScope = Array.from(simEngine.activeLineKeys)[0];
  } else if (willOpen && simEngine?.activeLineFilter && !['ALL', 'MULTI', 'NONE'].includes(simEngine.activeLineFilter)) {
    activeLineResourceScope = simEngine.activeLineFilter;
  }
  lineResBoardEl.classList.toggle('hidden', !willOpen);
  document.getElementById('btnLineResources')?.classList.toggle('active', willOpen);
  updateSelToolbar();
  if (willOpen) {
    document.getElementById('cpLineSelectPop')?.classList.add('hidden');
    if (typeof simEngine !== 'undefined' && !simEngine.nodes.size && !simEngine.operators.length) {
      simEngine.rebuildNetwork();
    }
    renderLineResourceBoard();
    const entry = popups.windows.get('lineRes');
    if (!entry?.customMoved) {
      popups.placeCentered(lineResBoardEl, { safeTop: 72, safeLeft: 64, safeRight: 64, fallbackW: 840, fallbackH: 650 });
    } else {
      popups.clampAll();
    }
    popups.bringToFront('lineRes');
  }
}

document.getElementById('btnLineResources')?.addEventListener('click', () => toggleLineResourceBoard());
document.getElementById('btnCloseLineResources')?.addEventListener('click', () => toggleLineResourceBoard(false));

// Cột Tab bên phải của Control Panel + Nút thu gọn chỉ còn icon
document.getElementById('btnCpToggleRail')?.addEventListener('click', () => {
  cpRailCollapsed = !cpRailCollapsed;
  try { localStorage.setItem('fc_cp_rail_collapsed', cpRailCollapsed ? '1' : '0'); } catch (_) {}
  syncCpRailState();
});
document.getElementById('cpTabRail')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.cp-rail-tab[data-cp-tab]');
  if (!btn) return;
  activeControlPanelTab = btn.dataset.cpTab || 'balance';
  syncCpRailState();
  renderLineResourceBoard();
});

// Bộ chọn Chuyền có tìm kiếm (hỗ trợ 100+ chuyền)
document.getElementById('btnCpLineSelect')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = document.getElementById('cpLineSelectPop');
  if (!pop) return;
  const willOpen = pop.classList.contains('hidden');
  pop.classList.toggle('hidden', !willOpen);
  if (willOpen) {
    const inp = document.getElementById('inpCpLineSearch');
    if (inp) { inp.value = ''; inp.focus(); }
    const summary = computeLineResourceSummary(store.factory.parts || [], store.factory.floorMarkings || [], activeLineResourceScope);
    renderCpLineDropdownList(summary.lineTabs);
  }
});
document.getElementById('inpCpLineSearch')?.addEventListener('input', () => {
  const summary = computeLineResourceSummary(store.factory.parts || [], store.factory.floorMarkings || [], activeLineResourceScope);
  renderCpLineDropdownList(summary.lineTabs);
});
document.getElementById('lineResTabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-res-scope]');
  if (!btn) return;
  activeLineResourceScope = btn.dataset.resScope || 'ALL';
  document.getElementById('cpLineSelectPop')?.classList.add('hidden');
  renderLineResourceBoard();
});

// Chỉnh sửa UPH mục tiêu chuyền trực tiếp trên Hero Control Panel
document.getElementById('lineResHero')?.addEventListener('change', (e) => {
  if (e.target.id !== 'inpCpTargetUph') return;
  if (activeLineResourceScope === 'ALL' || activeLineResourceScope === '__OUTSIDE__') return;
  const uph = Math.max(0, Math.round(Number(e.target.value) || 0));
  const updatedN = store.setLineTargetUph(activeLineResourceScope, uph, true, false);
  simEngine.rebuildNetwork();
  renderLineResourceBoard();
  const tk = computeTaktSecFromUph(uph);
  toast(uph > 0
    ? t('cp_toast_uph_set', { uph, tk, n: updatedN })
    : t('cp_toast_uph_cleared'));
});
document.getElementById('lineResHero')?.addEventListener('click', (e) => {
  const btn = e.target.closest('#btnCpSyncUph');
  if (!btn) return;
  if (activeLineResourceScope === 'ALL' || activeLineResourceScope === '__OUTSIDE__') return;
  const uph = Math.max(0, Math.round(Number(lineResBoardEl?.querySelector('#inpCpTargetUph')?.value) || 0));
  if (!(uph > 0)) {
    toast(t('cp_toast_uph_need'), true);
    return;
  }
  const updatedN = store.setLineTargetUph(activeLineResourceScope, uph, true, true);
  simEngine.rebuildNetwork();
  renderLineResourceBoard();
  toast(t('cp_toast_uph_forced', { n: updatedN, tk: computeTaktSecFromUph(uph) }));
});

// Tương tác chỉnh sửa trực tiếp trong bảng Chuyền / OP / Máy / Xe & Focus 3D + IE Sim Config
document.getElementById('lineResBody')?.addEventListener('change', (e) => {
  const cfgEl = e.target.closest('[data-cp-simcfg]');
  if (cfgEl) {
    const key = cfgEl.dataset.cpSimcfg;
    const patch = {};
    if (key === 'stochasticMode' || key === 'breakEnabled') {
      patch[key] = Boolean(cfgEl.checked);
      if (key === 'stochasticMode' && patch[key] && !(simEngine.getSimConfig().ctCvPct > 0)) {
        patch.ctCvPct = 12;
      }
    } else {
      patch[key] = Number(cfgEl.value) || 0;
      if (key === 'ctCvPct' && patch[key] > 0) patch.stochasticMode = true;
    }
    simEngine.setSimConfig(patch);
    renderLineResourceBoard();
    return;
  }
  const el = e.target.closest('[data-cp-part][data-cp-field]');
  if (!el) return;
  const pid = el.dataset.cpPart;
  const field = el.dataset.cpField;
  const p = store.getPart(pid);
  if (!p) return;
  if (field === 'l_m') {
    const lenMm = Math.max(400, Math.min(30000, Math.round((parseFloat(el.value) || 1) * 1000)));
    store.updatePart(pid, { l: lenMm }, true);
  } else if (field === 'speedM_s' || field === 'beltSpeed') {
    const spd = Math.max(0.05, Math.min(3, Math.round((parseFloat(el.value) || 0.35) * 100) / 100));
    const curSpec = getConveyorPitchSpec(p, getEffectiveContract(p)?.traits);
    const pitchM = (curSpec.pitchCm || 30) * 0.01;
    const pitchSec = Math.max(0.2, Math.min(120, Math.round((pitchM / spd) * 100) / 100));
    store.updatePart(pid, { speedM_s: spd, pitchSec }, true);
  } else if (field === 'stationCode') {
    store.updatePart(pid, { stationCode: String(el.value || '').trim() }, true);
  } else if (field === 'opRole') {
    store.updatePart(pid, { opRole: el.value || 'station' }, true);
  } else if (field === 'cycleTimeSec') {
    const ct = Math.max(0.2, Math.min(600, Math.round((parseFloat(el.value) || 5) * 10) / 10));
    store.updatePart(pid, { cycleTimeSec: ct, manualCycleTime: true }, true);
  } else if (field === 'testTimeSec') {
    const tt = Math.max(0.2, Math.min(600, Math.round((parseFloat(el.value) || 3) * 10) / 10));
    store.updatePart(pid, { testTimeSec: tt, manualCycleTime: true }, true);
  } else if (field === 'efficiencyPct') {
    const eff = Math.max(20, Math.min(150, Math.round(parseFloat(el.value) || 100)));
    store.updatePart(pid, { efficiencyPct: eff }, true);
  } else if (field === 'failRatePct') {
    const fail = Math.max(0, Math.min(100, Math.round(parseFloat(el.value) || 0)));
    store.updatePart(pid, { failRatePct: fail }, true);
  } else if (field === 'mtbfMin') {
    const mtbf = Math.max(0, Math.min(9999, Math.round(parseFloat(el.value) || 0)));
    store.updatePart(pid, { mtbfMin: mtbf }, true);
  } else if (field === 'mttrSec') {
    const mttr = Math.max(0, Math.min(3600, Math.round(parseFloat(el.value) || 0)));
    store.updatePart(pid, { mttrSec: mttr }, true);
  } else if (field === 'machineMode') {
    const nextMode = el.value === 'offline' ? 'offline' : el.value === 'inline' ? 'inline' : 'auto';
    store.updatePart(pid, { machineMode: nextMode }, true);
  } else if (field === 'vehSpeedM_s' || field === 'vehicleSpeedMps') {
    const vs = Math.max(0.2, Math.min(8, Math.round((parseFloat(el.value) || 1.2) * 10) / 10));
    store.updatePart(pid, { vehSpeedM_s: vs }, true);
  }
  simEngine.rebuildNetwork();
  renderLineResourceBoard();
});

document.getElementById('lineResBody')?.addEventListener('click', (e) => {
  const ffCancel = e.target.closest('[data-cp-ff-cancel]');
  if (ffCancel) {
    simEngine.cancelFastForward();
    return;
  }
  const ffBtn = e.target.closest('[data-cp-ff]');
  if (ffBtn) {
    const durSec = Math.max(60, Number(ffBtn.dataset.cpFf) || 600);
    const durLbl = durSec >= 28800 ? t('ie_ff_8h') : (durSec >= 3600 ? t('ie_ff_1h') : t('ie_ff_10m'));
    let lastProgPaint = 0;
    simEngine.runFastForward(durSec, {
      fixedDt: 0.05,
      onProgress: (pct) => {
        const now = performance.now();
        if (pct === 0 || pct >= 100 || now - lastProgPaint > 120) {
          lastProgPaint = now;
          const progEl = lineResBoardEl?.querySelector('.cp-ff-prog');
          if (progEl) progEl.textContent = t('ie_ff_running', { pct });
          else renderLineResourceBoard();
        }
      }
    }).then((finalM) => {
      renderLineResourceBoard(finalM);
      updateSimBarUI(finalM, true);
      toast(t('ie_ff_done', { dur: durLbl, t: finalM.simTime.toFixed(0) }));
    });
    return;
  }
  const focusBtn = e.target.closest('[data-cp-focus-id]');
  if (focusBtn) {
    const pid = focusBtn.dataset.cpFocusId;
    const tp = pid ? store.getPart(pid) : null;
    if (tp) {
      const tpLv = tp.levelId || 'lv-1';
      if (store.activeLevelId !== tpLv || store.getLevelDisplayMode(tpLv) !== 'full') {
        store.activeLevelId = tpLv;
        const lvObj = store.getLevelById(tpLv);
        if (lvObj) {
          lvObj.visible = true;
          if (store.levelViewMode === 'custom') lvObj.ghost = false;
        }
        syncGroundPlaneToActiveLevel();
        renderLevelsBar();
        store.emit('visibility');
      }
      store.selectOnly(pid);
      scene3d.frameVisibleOrSelected(true, true);
      updateSelToolbar();
    }
    return;
  }
  const togBtn = e.target.closest('[data-cp-toggle-manual]');
  if (togBtn) {
    const pid = togBtn.dataset.cpToggleManual;
    const p = store.getPart(pid);
    if (!p) return;
    if (p.manualCycleTime) {
      const lIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
      const info = lIdx.resolvePartLine(p, 100);
      if (info?.taktSec) {
        const testLike = /TEST|AOI|ICT|FCT|XRAY|INSPECT|CHECKWEIGH|BURNIN|QC_MICROSCOPE/i.test(`${p.assetId || ''} ${p.name || ''}`);
        const hSec = Math.min(Number(p.handlingTimeSec ?? 1.2), info.taktSec * 0.35);
        const patch = testLike
          ? { testTimeSec: Math.max(0.4, Math.round(Math.max(0.4, info.taktSec - hSec) * 10) / 10), cycleTimeSec: info.taktSec, manualCycleTime: false }
          : { cycleTimeSec: info.taktSec, manualCycleTime: false };
        store.updatePart(pid, patch, true);
        toast(t('cp_toast_uph_resynced', { tk: info.taktSec }));
      } else {
        store.updatePart(pid, { manualCycleTime: false }, true);
      }
    } else {
      store.updatePart(pid, { manualCycleTime: true }, true);
    }
    simEngine.rebuildNetwork();
    renderLineResourceBoard();
  }
});

syncCpRailState();

document.getElementById('btnCopyLineResources')?.addEventListener('click', async () => {
  const summary = computeLineResourceSummary(
    store.factory.parts || [],
    store.factory.floorMarkings || [],
    activeLineResourceScope
  );
  const tab = summary.lineTabs.find(tb => tb.key === activeLineResourceScope) || summary.lineTabs[0];
  const rows = buildLineResourceRowsForExport(summary);
  const lines = [
    `${t('res_title').toUpperCase()} — ${tab?.label || t('all_factory')} (${store.factory.meta?.name || t('project')})`,
    `${t('pres_conveyors')}: ${summary.totals.totalConveyorMeters.toFixed(1)} m | OP: ${summary.totals.totalOperators} | ${t('cp_items_count', { n: summary.totals.totalParts })}`,
    '------------------------------------------------------------',
    ...rows.map(r => `[${r.group}] ${r.name}: ${r.qty}${r.detail ? ` (${r.detail})` : ''}`)
  ];
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    toast(t('cp_toast_copied'));
  } catch (_) {
    toast(t('cp_toast_copy_fail'), true);
  }
});

document.getElementById('btnExportLineCsv')?.addEventListener('click', () => {
  const summary = computeLineResourceSummary(
    store.factory.parts || [],
    store.factory.floorMarkings || [],
    activeLineResourceScope
  );
  const tab = summary.lineTabs.find(tb => tb.key === activeLineResourceScope) || summary.lineTabs[0];
  const rows = buildLineResourceRowsForExport(summary);
  const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csvLines = [
    [t('cp_export_group_col'), t('cp_export_name_col'), t('cp_export_qty_col'), t('cp_export_detail_col')].map(csvEsc).join(','),
    ...rows.map(r => [r.group, r.name, r.qty, r.detail].map(csvEsc).join(','))
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const slug = String(tab?.label || 'toan-xuong').toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'tai-nguyen';
  a.download = `tai-nguyen-${slug}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`📥 Đã xuất bảng kê "${tab?.label || 'Toàn xưởng'}" (.CSV mở chuẩn Excel)`);
});

function renderStats() {
  document.getElementById('btnName').textContent = localizeProjectName(store.factory.meta.name);
  renderLineResourceBoard();
}

function renderViewChips() {
  const box = document.getElementById('viewChips');
  box.innerHTML = '';
  const iso = store.isolateTarget;

  const addChip = (label, color, target) => {
    const active = target ? (iso && iso.kind === target.kind && iso.id === target.id) : !iso;
    const b = document.createElement('button');
    b.className = `chip ${active ? 'active' : ''}`;
    b.innerHTML = `${color ? `<span class="dot" style="background:${_escRes(color)}"></span>` : iconSvg('eye', 'ico sm')} ${_escRes(label)}`;
    b.addEventListener('click', () => {
      store.isolateTarget = target;
      store.selectedIds.clear();
      store.emit('visibility');
      scene3d.frameVisibleOrSelected(false, false);
      closeAllMenus();
    });
    box.appendChild(b);
  };

  addChip(t('all_scope'), null, null);
  if ((store.factory.zones || []).length > 1) {
    for (const z of store.factory.zones) {
      addChip(z.name.split('—')[0].trim(), z.color, { kind: 'zone', id: z.id });
    }
  }
  for (const l of store.factory.lines) {
    if (l.id === 'line-struct' || store.factory.lines.length <= 1) continue;
    addChip(l.name.split('—')[0].trim(), l.color, { kind: 'line', id: l.id });
  }
}

const _activeEphemeralCustomIds = new Set();

function evictCustomPartGpuCaches(partIds) {
  if (!partIds) return;
  const list = Array.from(partIds).filter(Boolean);
  if (!list.length) return;
  scene3d?.modelCache?.evictPartIds?.(list);
  studioThumbRenderer?.evictPartIds?.(list);
}

function clearActiveShareSessionForNewLocalProject() {
  if (!store.ephemeralShareSession) return;
  const evictedIds = new Set([..._activeEphemeralCustomIds, ...getEphemeralSharedPartIds()]);
  _activeEphemeralCustomIds.clear();
  clearEphemeralSharedAssets();
  evictCustomPartGpuCaches(evictedIds);
  store.ephemeralShareSession = null;
  store._preShareLocalProjectBackup = null;
  store._preShareHadSavedLocal = false;
  syncShareSessionUI();
  stripShareQueryFromUrl();
  void loadLibrary(store);
}

// Hộp thoại Dự án mới / Tự xây mặt bằng từ số 0
const modalNewProj = document.getElementById('modalNewProject');
function initNewProjectModal() {
  const grid = document.getElementById('projectTplGrid');
  grid.innerHTML = '';
  const tplIconKey = {
    'ems-3floor-megafactory': 'spark',
    'custom-free': 'plus'
  };
  for (const tpl of PROJECT_TEMPLATES) {
    const loc = getLocalizedProjectTpl(tpl);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tpl-card';
    btn.innerHTML = `
      <div class="tpl-icon">${iconSvg(tplIconKey[tpl.id] || 'cube', 'ico xl')}</div>
      <div class="tpl-name">${_escRes(loc.name)}</div>
      <div class="tpl-desc">${_escRes(loc.desc)}</div>
    `;
    btn.addEventListener('click', () => {
      if (!guardNotViewOnlyShare()) return;
      clearActiveShareSessionForNewLocalProject();
      store.newProjectFromTemplate(tpl.id);
      simEngine.setActiveLines('ALL');
      simEngine.reset();
      modalNewProj.classList.add('hidden');
      syncGroundPlaneToActiveLevel();
      scene3d.frameVisibleOrSelected(false, false);
      if (tpl.id === 'custom-free') {
        setWorkspaceMode('build');
        setBuildTool('room');
        toast(t('opt_floor_hint'));
      } else {
        setWorkspaceMode('furnish');
        toast(loc.name);
      }
    });
    grid.appendChild(btn);
  }
}
initNewProjectModal();

document.getElementById('btnNewProject').addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  modalNewProj.classList.remove('hidden');
});
document.getElementById('btnLoadSmartFactory')?.addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  clearActiveShareSessionForNewLocalProject();
  store.newProjectFromTemplate('ems-3floor-megafactory');
  simEngine.setActiveLines('ALL');
  simEngine.reset();
  syncGroundPlaneToActiveLevel();
  scene3d.frameVisibleOrSelected(false, false);
  setWorkspaceMode('sim');
  toast(t('smart_factory'));
});
document.getElementById('btnCloseNewProj').addEventListener('click', () => modalNewProj.classList.add('hidden'));

const btnNameEditEl = document.getElementById('btnNameEdit');
btnNameEditEl.addEventListener('click', async () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  const name = await popups.prompt({
    title: t('prompt_project_name_title'),
    defaultValue: store.factory.meta.name,
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: btnNameEditEl
  });
  if (name && name.trim()) { store.factory.meta.name = name.trim(); store.emit('change'); }
});
function openProjectJsonFile(file) {
  if (!file || !guardNotViewOnlyShare()) return;
  if (/\.fcad$/i.test(file.name || '')) {
    void openFcadFile(file);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const rawTxt = String(reader.result || '');
    const parsed = parseAndValidateProjectJson(rawTxt);
    if (parsed.isMoiBridge) {
      toast(t('proj_invalid_json'), true, true);
      return;
    }
    if (!parsed.ok || !parsed.project) {
      toast(parsed.error || t('proj_invalid_json'), true, true);
      return;
    }
    clearActiveShareSessionForNewLocalProject();
    store.loadProject(parsed.project);
    simEngine.setActiveLines('ALL');
    simEngine.reset();
    refreshSimLineOptions();
    syncGroundPlaneToActiveLevel();
    scene3d.frameVisibleOrSelected(false, false);
    toast(`${t('proj_loaded_json')}: "${parsed.project.meta?.name || file.name}"`);
  };
  reader.readAsText(file);
}

document.getElementById('btnSaveProjectJson')?.addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  exportProjectJson(store);
  toast(t('proj_save_json'));
});
document.getElementById('btnOpenProjectJson')?.addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  document.getElementById('inpProjectJsonFile')?.click();
});
document.getElementById('inpProjectJsonFile')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) openProjectJsonFile(file);
  e.target.value = '';
});
function openCinemaRecorderPopover(anchorMode = 'rail') {
  const pop = document.getElementById('cinemaRecordPop');
  if (!pop) return;
  const willOpen = pop.classList.contains('hidden');
  closeAllMenus();
  document.getElementById('presLinePop')?.classList.add('hidden');
  if (!willOpen) {
    pop.classList.add('hidden');
    return;
  }
  pop.classList.toggle('anchor-present', anchorMode === 'present');
  pop.classList.remove('hidden');
}

document.getElementById('btnMenuRecord')?.addEventListener('click', (e) => {
  e.stopPropagation();
  openCinemaRecorderPopover(workspaceMode === 'present' ? 'present' : 'rail');
});

document.getElementById('btnRailRecord')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const stNow = cinemaRecorder?.getState?.()?.state;
  if (stNow === 'recording' || stNow === 'paused') {
    void cinemaRecorder?.stop?.('manual');
    return;
  }
  openCinemaRecorderPopover('rail');
});

document.getElementById('btnExport').addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  exportAutoCadDxf(store, 'all');
  toast('Đã tải bản vẽ AutoCAD .DXF (1:1 mm)');
});

// ==================== KHỞI ĐỘNG 3D, MÔ PHỎNG & BỘ NHẬP PART ====================
const scene3d = new FactoryScene3D(canvas, store, {
  externalPicking: true,
  onEngineReady: () => setTimeout(onEngineReady, 0)
});
studioThumbRenderer.setBusyGuard(() => Boolean(scene3d?.isMotionBusy?.()));

let _lastSimUiTs = 0;
let _lastSimUiRunning = null;
let _lastSimUiSpeed = null;

function updateSimBarUI(m, force = false) {
  if (!m) return;
  const now = performance.now();
  const stateChanged = force || m.running !== _lastSimUiRunning || m.speed !== _lastSimUiSpeed || m.simTime === 0;
  if (!stateChanged && (now - _lastSimUiTs) < 110) return;
  _lastSimUiTs = now;
  _lastSimUiRunning = m.running;
  _lastSimUiSpeed = m.speed;

  const spdVal = Number(m.speed ?? 1);
  const spdTxt = `${Number.isInteger(spdVal) ? spdVal : spdVal.toFixed(1)}×`;
  const playBtn = document.getElementById('btnSimPlay');
  const playUiKey = `${getLang()}|${m.running ? 1 : 0}|${spdTxt}`;
  if (playBtn.dataset.uiKey !== playUiKey) {
    playBtn.dataset.uiKey = playUiKey;
    playBtn.innerHTML = `${iconSvg(m.running ? 'pause' : 'play', 'ico sm')} <span>${m.running ? t('pause') : t('play')}</span> <em id="lblIslandSpeed" class="di-speed-tag">${spdTxt}</em>`;
  }
  playBtn.classList.toggle('running', m.running);

  const spdSlider = document.getElementById('simSpeedSlider');
  const spdBadge = document.getElementById('lblSimSpeedVal');
  if (spdSlider && document.activeElement !== spdSlider) spdSlider.value = String(spdVal);
  if (spdBadge) spdBadge.textContent = spdTxt;

  const simBarEl = document.getElementById('simBar');
  if (simBarEl && !simBarEl.classList.contains('hidden')) {
    document.getElementById('simKpiTime').innerHTML = `${iconSvg('clock', 'ico sm')} ${m.simTime.toFixed(1)}s`;
    document.getElementById('simKpiWip').innerHTML = `${iconSvg('box', 'ico sm')} ${t('active')}: ${m.wip}`;
    document.getElementById('simKpiOp').innerHTML = `${iconSvg('user', 'ico sm')} ${t('operators')}: ${m.opCount ?? 0}`;
    document.getElementById('simKpiDone').innerHTML = `${iconSvg('check', 'ico sm')} ${t('output')}: ${m.completed || 0}`;
    const bypassEl = document.getElementById('simKpiBypass');
    const bp = m.bypassedCount || 0;
    const drp = m.droppedCount || 0;
    const warnLabel = drp > 0 && bp > 0
      ? `${t('dropped')}: ${drp} · ${t('bypass')}: ${bp}`
      : drp > 0
        ? `${t('dropped')}: ${drp}`
        : `${t('bypass')}: ${bp}`;
    bypassEl.innerHTML = `${iconSvg('alert', 'ico sm')} ${warnLabel}`;
    bypassEl.classList.toggle('hidden', bp === 0 && drp === 0);
    bypassEl.classList.toggle('warn', bp > 0 || drp > 0);
    document.getElementById('simKpiThroughput').innerHTML = `${iconSvg('speed', 'ico sm')} ${m.throughputPerHour} /h`;
    document.getElementById('simKpiLinks').innerHTML = `${iconSvg('link', 'ico sm')} ${m.linkCount} ${t('links')}`;
  }

  renderLineResourceBoard(m, true);
  updatePresentationMetricsUI(m);
  const sel = store.getSelectedParts();
  if (sel.length === 1 && (isContainerCapablePart(sel[0]) || isUnderrideLiftablePart(sel[0])) && !isVehiclePart(sel[0])) {
    const liveCnt = simEngine.containers.get(sel[0].id);
    if (liveCnt) {
      const fillTxt = formatLiveContainerFillText(sel[0], liveCnt);
      const fillEl = document.getElementById('lblContainerFill');
      if (fillEl) fillEl.textContent = fillTxt;
      const accFillEl = accPanel?.querySelector('#accLiveContainerFill');
      if (accFillEl && accFillEl.dataset.partId === sel[0].id) accFillEl.textContent = fillTxt;
    }
  }
}

const simEngine = new FactorySimEngine(store, scene3d, updateSimBarUI);
scene3d.setSceneRebuiltCallback((reason = 'rebuild') => {
  if (reason === 'spatial') {
    if (simEngine.running || simEngine.simTime > 0) {
      simEngine.syncLivePosesTo3D?.();
      simEngine._syncVehicleVisuals?.();
      simEngine._animateMovableNodes?.(0);
      simEngine.crowdFlow?._sync3DVisuals?.();
    }
    simEngine._syncVisuals?.();
  } else {
    simEngine.syncLivePosesTo3D?.();
    if (simEngine.running || simEngine.simTime > 0) {
      simEngine._syncVehicleVisuals?.();
      simEngine._animateMovableNodes?.(0);
      simEngine.crowdFlow?._sync3DVisuals?.();
      simEngine._syncVisuals?.();
    }
  }
});

function ensureFactoryRouting() {
  store.factory.routing = ensureRoutingGraph(store.factory.routing || createDefaultRouting());
  return store.factory.routing;
}

const routingBoardEl = document.getElementById('routingBoard');
const flowchartEditor = new FlowchartRoutingEditor(
  routingBoardEl,
  store,
  (msg) => commitRoutingChange(msg)
);

function startPlacingWaypointPin() {
  const pinTpl = store.getAllCatalog().find(c => c.assetId === 'LGC_WAYPOINT_PIN_01');
  if (!pinTpl) return;
  toggleRoutingBoard(false);
  if (workspaceMode !== 'design') setWorkspaceMode('design');
  startPlacing(pinTpl, true);
  hint(`${t('fc_pal_pin')} — Click trên mặt sàn để ghim điểm đến & phạm vi bán kính (Esc để dừng)`);
}
flowchartEditor.onPlacePin = () => startPlacingWaypointPin();

function commitRoutingChange(msg = '') {
  store.emit('geometry');
  simEngine.rebuildNetwork();
  renderRoutingBoard();
  updateSelToolbar();
  updateSimBarUI(simEngine.getMetrics());
  if (msg) toast(msg);
}

function renderRoutingBoard() {
  if (!routingBoardEl || routingBoardEl.classList.contains('hidden')) return;
  flowchartEditor.render();
}

function toggleRoutingBoard(forceOpen = null, flowMode = null, lineKey = null) {
  const willOpen = forceOpen !== null ? forceOpen : routingBoardEl.classList.contains('hidden');
  if (willOpen && !guardNotViewOnlyShare()) return;
  routingBoardEl.classList.toggle('hidden', !willOpen);
  document.getElementById('btnSimRouting').classList.toggle('active', willOpen);
  updateSelToolbar();
  if (willOpen) {
    toggleLineResourceBoard(false);
    if (flowMode || lineKey) flowchartEditor.setMode(flowMode || 'op', lineKey);
    else renderRoutingBoard();
    const rEntry = popups.windows.get('routing');
    if (!rEntry?.customMoved) {
      popups.placeCentered(routingBoardEl, { safeTop: 76, safeLeft: 72, fallbackW: 980, fallbackH: 580 });
    } else {
      popups.clampAll();
    }
    popups.bringToFront('routing');
    requestAnimationFrame(() => flowchartEditor.render());
  }
}

routingBoardEl.addEventListener('click', (e) => {
  if (e.target.closest('#btnCloseRoutingBoard')) toggleRoutingBoard(false);
});

document.getElementById('btnSimPlay').addEventListener('click', () => {
  if (workspaceMode !== 'sim') setWorkspaceMode('sim');
  if (simEngine.running) simEngine.pause();
  else simEngine.play();
});
document.getElementById('btnSimReset')?.addEventListener('click', () => {
  simEngine.reset();
  updateSimBarUI(simEngine.getMetrics(), true);
  toast('Đã đặt lại mô phỏng');
});
document.getElementById('simSpeedSlider')?.addEventListener('input', (e) => {
  const badge = document.getElementById('lblSimSpeedVal');
  if (badge) badge.textContent = `${e.target.value}×`;
  simEngine.setSpeed(e.target.value);
});
document.getElementById('btnSimRouting').addEventListener('click', () => {
  const filterVal = simEngine.activeLineKeys instanceof Set && simEngine.activeLineKeys.size === 1
    ? Array.from(simEngine.activeLineKeys)[0]
    : (simEngine.activeLineFilter && simEngine.activeLineFilter !== 'ALL' && simEngine.activeLineFilter !== 'MULTI' && simEngine.activeLineFilter !== 'NONE'
      ? simEngine.activeLineFilter
      : null);
  toggleRoutingBoard(null, null, filterVal);
});
document.getElementById('btnOpenRoutingFromOp').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  let targetStreamKey = null;
  if (sel.length === 1) {
    const sIdx = buildInputStreamsIndex(store.factory.parts || [], store.factory.floorMarkings || []);
    targetStreamKey = sIdx.resolvePartStream(sel[0])?.streamKey || null;
  }
  toggleRoutingBoard(true, 'op', targetStreamKey);
});

function updateSimLinePickerLabel(lines) {
  const lbl = document.getElementById('lblSimLineFilter');
  const chkAll = document.getElementById('chkSimLineAll');
  const activeSet = simEngine.activeLineKeys;
  if (!lbl) return;
  if (activeSet === null) {
    if (chkAll) { chkAll.checked = true; chkAll.indeterminate = false; }
    lbl.textContent = lines.length >= 2 ? `${t('all_lines')} (${lines.length})` : t('all_lines');
    return;
  }
  const selected = lines.filter(l => activeSet.has(normalizeLabelKey(l.lineKey)));
  if (chkAll) {
    chkAll.checked = selected.length === lines.length && lines.length > 0;
    chkAll.indeterminate = selected.length > 0 && selected.length < lines.length;
  }
  if (selected.length === 0) {
    lbl.textContent = t('n_lines_selected', { n: 0 });
  } else if (selected.length === 1) {
    lbl.textContent = formatLineLabel(selected[0].lineCode, selected[0].isAutoUnnamed);
  } else if (selected.length === lines.length) {
    lbl.textContent = `${t('all_lines')} (${lines.length})`;
  } else {
    lbl.textContent = t('n_lines_selected', { n: `${selected.length}/${lines.length}` });
  }
}

function refreshSimLineOptions() {
  const listEl = document.getElementById('simLineChecklist');
  if (!listEl) return;
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const lines = lineIdx.productionLines || [];

  // Prune removed lines from activeLineKeys if user deleted a marking
  if (simEngine.activeLineKeys instanceof Set) {
    const validNorm = new Set(lines.map(l => normalizeLabelKey(l.lineKey)));
    const kept = Array.from(simEngine.activeLineKeys).filter(k => validNorm.has(k));
    if (kept.length !== simEngine.activeLineKeys.size) {
      simEngine.setActiveLines(kept.length === lines.length ? 'ALL' : kept);
    }
  }

  if (!lines.length) {
    listEl.innerHTML = `<div class="di-line-empty">—</div>`;
    updateSimLinePickerLabel(lines);
    return;
  }

  const activeSet = simEngine.activeLineKeys;
  const searchQ = String(document.getElementById('inpSimLineSearch')?.value || '').trim().toLowerCase();
  listEl.innerHTML = lines.map(ln => {
    const normKey = normalizeLabelKey(ln.lineKey);
    const checked = activeSet === null || activeSet.has(normKey);
    const segTxt = ln.segments?.length ? ` (${ln.segments.slice(0, 3).join(', ')})` : '';
    const uphTxt = ln.targetUph > 0 ? ` · ${ln.targetUph}/h` : '';
    const baseLineLbl = formatLineLabel(ln.lineCode, ln.isAutoUnnamed);
    const labelTxt = `${baseLineLbl}${ln.isAutoUnnamed ? '' : segTxt}${uphTxt}`;
    const hiddenStyle = searchQ && !labelTxt.toLowerCase().includes(searchQ) ? ' style="display:none"' : '';
    return `
      <label class="di-line-chk"${hiddenStyle}>
        <input type="checkbox" data-sim-line-key="${_escRes(ln.lineKey)}" ${checked ? 'checked' : ''} />
        <span>${_escRes(labelTxt)}</span>
      </label>
    `;
  }).join('');

  updateSimLinePickerLabel(lines);
}

document.getElementById('inpSimLineSearch')?.addEventListener('input', () => {
  const q = String(document.getElementById('inpSimLineSearch')?.value || '').trim().toLowerCase();
  document.querySelectorAll('#simLineChecklist .di-line-chk').forEach(lbl => {
    const txt = (lbl.textContent || '').toLowerCase();
    lbl.style.display = (!q || txt.includes(q)) ? '' : 'none';
  });
});

document.getElementById('btnSimLineFilter')?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!simLineFilterPop) return;
  const willOpen = simLineFilterPop.classList.contains('hidden');
  closeAllMenus();
  if (willOpen) {
    const sInp = document.getElementById('inpSimLineSearch');
    if (sInp) sInp.value = '';
    refreshSimLineOptions();
    simLineFilterPop.classList.remove('hidden');
    e.currentTarget.classList.add('open');
  }
});

document.getElementById('chkSimLineAll')?.addEventListener('change', (e) => {
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const lines = lineIdx.productionLines || [];
  const allOn = Boolean(e.target.checked);
  if (allOn) {
    simEngine.setActiveLines('ALL');
  } else {
    simEngine.setActiveLines([]);
  }
  refreshSimLineOptions();
  updateSimBarUI(simEngine.getMetrics());
  if (lineResBoardEl && !lineResBoardEl.classList.contains('hidden')) {
    activeLineResourceScope = 'ALL';
    renderLineResourceBoard();
  }
  toast(allOn
    ? `Running all ${lines.length || ''} 5S lines`
    : 'Paused all lines — check one or more lines to simulate');
});

document.getElementById('simLineChecklist')?.addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-sim-line-key]');
  if (!cb) return;
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const lines = lineIdx.productionLines || [];
  const checkedBoxes = Array.from(document.querySelectorAll('#simLineChecklist input[data-sim-line-key]:checked'));
  const checkedKeys = checkedBoxes.map(el => el.dataset.simLineKey).filter(Boolean);
  if (lines.length > 0 && checkedKeys.length === lines.length) {
    simEngine.setActiveLines('ALL');
  } else {
    simEngine.setActiveLines(checkedKeys);
  }
  updateSimLinePickerLabel(lines);
  updateSimBarUI(simEngine.getMetrics());
  if (lineResBoardEl && !lineResBoardEl.classList.contains('hidden')) {
    activeLineResourceScope = checkedKeys.length === 1 ? checkedKeys[0] : 'ALL';
    renderLineResourceBoard();
  }
});

// ==================== ĐĂNG KÝ TOÀN BỘ CỬA SỔ POPUP VÀO UNIFIED POPUP MANAGER ====================
popups.register('routing', routingBoardEl, {
  handleSelector: '.fc-header',
  closeOnOutside: true,
  onClose: () => toggleRoutingBoard(false),
  ignoreOutsideSelectors: ['#btnSimRouting', '#btnOpenRoutingFromOp', '#btnOpenVehFlowFromSel', '#btnOpenVehFlowFromElev', '#btnOpenCrowdFlowFromSel', '#btnOpenCrowdFlowFromPin']
});
popups.register('lineRes', lineResBoardEl, {
  handleSelector: '.lr-head',
  closeOnOutside: true,
  onClose: () => toggleLineResourceBoard(false),
  ignoreOutsideSelectors: ['#btnLineResources']
});
popups.register('acc', accPanel, {
  handleSelector: '.acc-head',
  closeOnOutside: true,
  onClose: () => hideAccPanel(),
  ignoreOutsideSelectors: ['#selToolbar', '#btnAccessories']
});
popups.register('sel', selToolbar, {
  handleSelector: '.sel-head-row',
  closeOnOutside: false,
  preserveCustomPos: true
});
popups.register('archEdit', document.getElementById('archEditPop'), {
  handleSelector: '.arch-edit-head',
  closeOnOutside: false
});
popups.register('tray', trayEl, {
  handleSelector: '#trayDragHandle',
  closeOnOutside: true,
  isOpen: () => !pinnedTray && !trayEl.classList.contains('hidden'),
  onClose: () => closeTrayContext(),
  ignoreOutsideSelectors: ['#btnTogglePinnedTray']
});
const modalImpEl = document.getElementById('modalImportPart');
if (modalImpEl) {
  popups.register('modalImport', modalImpEl, {
    handleSelector: '.gmodal-head',
    isModalBackdrop: true,
    dragTargetEl: modalImpEl.querySelector('.gmodal') || modalImpEl,
    closeOnOutside: true,
    onClose: () => document.getElementById('impBtnClose')?.click()
  });
}
if (modalNewProj) {
  popups.register('modalNewProj', modalNewProj, {
    handleSelector: '.gmodal-head',
    isModalBackdrop: true,
    dragTargetEl: modalNewProj.querySelector('.gmodal') || modalNewProj,
    closeOnOutside: true,
    onClose: () => modalNewProj.classList.add('hidden')
  });
}

const importer = new PartImportController(store, () => THREE, {
  onToast: toast,
  onImported: (savedPart) => {
    activeTab = 'all';
    activeGroupFilter = 0;
    renderTray();
    const tpl = store.libraryTemplates.find(t => t.libId === savedPart.id);
    if (tpl && ready) {
      startPlacing(tpl, true);
      hint(`Imported "${tpl.name}" — Click on floor to place`);
    }
  }
});

document.getElementById('btnOpenImport').addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  closeAllMenus();
  importer.openPicker();
});

document.getElementById('inpQuickLenM').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (!raw || raw <= 0) return;
  const newMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
  stretchPartLengthMm(sel[0], newMm);
});

document.getElementById('inpQuickWidM').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (!raw || raw <= 0) return;
  const newMm = Math.max(280, Math.min(2500, raw >= 150 ? Math.round(raw) : Math.round(raw * 1000)));
  store.updatePart(sel[0].id, { w: newMm }, true);
  toast(`Đã đổi bề rộng băng tải thành ${fmtM(newMm)} m`);
});

document.getElementById('inpQuickHeightM')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (!raw || raw <= 0) return;
  const newMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
  const p = sel[0];
  const slopeM = getConveyorSlopeMetrics(p);
  if (slopeM.isSloped) {
    setConveyorSlopeHeightsMm(p, newMm, slopeM.hEndMm);
  } else {
    setConveyorHeightMm(p, newMm);
  }
});

document.getElementById('inpQuickHeightEndM')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (!raw || raw <= 0) return;
  const newMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
  const p = sel[0];
  setConveyorSlopeHeightsMm(p, Number(p.h) || 800, newMm);
});

document.getElementById('btnToggleConvSlope')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  toggleConveyorSlope(sel[0]);
});

document.getElementById('btnSwapConvSlope')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  swapConveyorSlope(sel[0]);
});

document.getElementById('inpFixedConvHM')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (!raw || raw <= 0) return;
  const newMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
  setConveyorHeightMm(sel[0], newMm);
});
document.getElementById('selConvHeightRow')?.querySelectorAll('[data-conv-h-preset]').forEach(btn => {
  btn.addEventListener('click', () => {
    const sel = store.getSelectedParts();
    if (sel.length !== 1) return;
    setConveyorHeightMm(sel[0], Number(btn.dataset.convHPreset));
  });
});
document.getElementById('btnFixedConvSyncH')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  syncConnectedConveyorChainHeight(sel[0]);
});

// Nhập tay Dài × Rộng (Bàn) & Dài × Rộng × Cao (Sản phẩm, Jig, Bàn bi lăn, Cửa sổ kèm Bệ Z)
function applyInlineDimInputs() {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const mode = getEditableSizeMode(p, getEffectiveContract(p));
  if (!mode) return;
  const parseMm = (id, cur, minMm, maxMm, allowZero = false) => {
    const el = document.getElementById(id);
    if (!el) return cur;
    const raw = parseFloat(String(el.value).replace(',', '.'));
    if (Number.isNaN(raw) || (!allowZero && raw <= 0) || (allowZero && raw < 0)) return cur;
    const mm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
    return Math.max(minMm, Math.min(maxMm, mm));
  };
  const nextL = parseMm('inpDimLM', p.l, 40, 15000);
  const nextW = parseMm('inpDimWM', p.w, 40, 15000);
  const patch = { l: nextL, w: nextW };
  if (mode === 'lwh') {
    const isConvBall = String(p.assetId || '') === 'CNV_BALL_TRANSFER_01';
    patch.h = parseMm('inpDimHM', p.h, isConvBall ? 220 : 20, isConvBall ? 1800 : 5000);
  }
  if (p.shape === 'window') {
    patch.z = parseMm('inpDimZM', Number(p.z) || 0, 0, 4000, true);
  }
  store.updatePart(p.id, patch, true);
  if (isAnyConveyorPart(p) && (workspaceMode === 'sim' || simEngine.simTime > 0)) {
    simEngine.rebuildNetwork();
  }
  updateSelToolbar();
  const zTxt = p.shape === 'window' && patch.z !== undefined ? ` · Z=${fmtM(patch.z)}m` : '';
  toast(`Đã đổi kích thước "${p.name}": ${fmtM(patch.l)}×${fmtM(patch.w)}${patch.h ? `×${fmtM(patch.h)}` : ''} m${zTxt}`);
}
document.getElementById('inpDimLM')?.addEventListener('change', applyInlineDimInputs);
document.getElementById('inpDimWM')?.addEventListener('change', applyInlineDimInputs);
document.getElementById('inpDimHM')?.addEventListener('change', applyInlineDimInputs);
document.getElementById('inpDimZM')?.addEventListener('change', applyInlineDimInputs);

// Chỉnh Góc cong (30°–180°), Bán kính R (m), Cao chân H (m), Rộng băng (m) cho Băng tải cong tham số
function applyCurvedConveyorParams(overrideAngle = null) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCurvedConveyorPart(sel[0])) return;
  const p = sel[0];
  const cur = computeCurvedConveyorSpec(p);
  const rawAng = overrideAngle !== null ? overrideAngle : parseFloat(String(document.getElementById('inpCurveAngleDeg')?.value || '').replace(',', '.'));
  const rawRad = parseFloat(String(document.getElementById('inpCurveRadiusM')?.value || '').replace(',', '.'));
  const rawH = parseFloat(String(document.getElementById('inpCurveHeightM')?.value || '').replace(',', '.'));
  const rawBw = parseFloat(String(document.getElementById('inpCurveBeltW')?.value || '').replace(',', '.'));
  const curveAngleDeg = (!Number.isNaN(rawAng) && rawAng > 0) ? Math.max(30, Math.min(180, Math.round(rawAng))) : cur.angleDeg;
  const curveBeltWidthM = (!Number.isNaN(rawBw) && rawBw > 0) ? Math.max(0.30, Math.min(1.20, Math.round(rawBw * 100) / 100)) : cur.beltW;
  const curveRadiusM = (!Number.isNaN(rawRad) && rawRad > 0) ? Math.max(curveBeltWidthM * 0.5 + 0.16, Math.min(2.60, Math.round(rawRad * 100) / 100)) : cur.radiusM;
  const nextHMm = (!Number.isNaN(rawH) && rawH > 0)
    ? Math.max(220, Math.min(1800, rawH >= 150 ? Math.round(rawH) : Math.round(rawH * 1000)))
    : Math.max(220, Math.round(Number(p.h) || 800));
  const nextSpec = computeCurvedConveyorSpec({ ...p, h: nextHMm, curveAngleDeg, curveRadiusM, curveBeltWidthM });
  store.updatePart(p.id, {
    curveAngleDeg,
    curveRadiusM,
    curveBeltWidthM,
    h: nextHMm,
    l: Math.round(nextSpec.sizeX * 1000),
    w: Math.round(nextSpec.sizeZ * 1000)
  }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(`↻ Băng tải cong ${curveAngleDeg}° · R=${curveRadiusM.toFixed(2)}m · H=${fmtM(nextHMm)}m`);
}
document.getElementById('inpCurveAngleDeg')?.addEventListener('change', () => applyCurvedConveyorParams(null));
document.getElementById('inpCurveRadiusM')?.addEventListener('change', () => applyCurvedConveyorParams(null));
document.getElementById('inpCurveHeightM')?.addEventListener('change', () => applyCurvedConveyorParams(null));
document.getElementById('inpCurveBeltW')?.addEventListener('change', () => applyCurvedConveyorParams(null));
document.getElementById('selCurveRow')?.querySelectorAll('[data-curve-angle]').forEach(btn => {
  btn.addEventListener('click', () => applyCurvedConveyorParams(Number(btn.dataset.curveAngle)));
});

// Gán link OP cho Thiết bị Bán tự động & Xe đẩy tay 1 mặt
document.getElementById('btnToggleSemiAuto')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const next = !isSemiAutoMachinePart(p);
  store.updatePart(p.id, { semiAuto: next }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(next ? '🔧 Đã bật Bán tự động — cần gán OP vận hành máy mới chạy' : '⚙️ Đã chuyển sang Tự động hoàn toàn');
});
document.getElementById('selMachineOpLink')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const opId = e.target.value || null;
  store.updatePart(p.id, { linkedOpId: opId }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  const opPart = opId ? (store.factory.parts || []).find(x => x.id === opId) : null;
  toast(opPart ? `🔗 Đã gán "${opPart.name}" vận hành "${p.name}"` : `Đã gỡ gán OP khỏi "${p.name}"`);
});

function applyConveyorPitchFromInputs() {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const rawSec = parseFloat(String(document.getElementById('inpConvPitchSec').value).replace(',', '.'));
  const rawCm = parseFloat(String(document.getElementById('inpConvPitchCm').value).replace(',', '.'));
  const curSpec = getConveyorPitchSpec(p, getEffectiveContract(p).traits);
  const pitchSec = (!Number.isNaN(rawSec) && rawSec > 0)
    ? Math.max(0.2, Math.min(120, Math.round(rawSec * 10) / 10))
    : curSpec.pitchSec;
  const pitchCm = (!Number.isNaN(rawCm) && rawCm >= 10)
    ? Math.max(10, Math.min(200, Math.round(rawCm)))
    : curSpec.pitchCm;
  const speedM_s = (pitchCm * 0.01) / pitchSec;
  store.updatePart(p.id, { pitchSec, pitchCm, speedM_s }, true);
  updateSelToolbar();
  toast(`⏱ Nhịp băng tải: ${pitchSec} s/ô (${pitchCm}cm · ${speedM_s.toFixed(2)} m/s)`);
}

document.getElementById('inpConvPitchSec').addEventListener('change', applyConveyorPitchFromInputs);
document.getElementById('inpConvPitchCm').addEventListener('change', applyConveyorPitchFromInputs);

document.getElementById('selOpRole').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const opId = sel[0].id;
  const role = e.target.value;
  if (role === 'packing') {
    store.updatePart(opId, { opRole: 'packing', stationCode: 'PACK', name: 'OP Xếp thùng (Pallet)' }, true);
    toast('📦 Đã chuyển sang OP Xếp thùng (Pallet Packing) — tự bê thùng đầy của OP Output xếp chồng lên Pallet & bù Pallet rỗng khi xe kéo đi!');
  } else if (role === 'output') {
    store.updatePart(opId, { opRole: 'output', stationCode: 'OUT', name: 'OP Output (Đóng khay)' }, true);
    toast('📦 Đã chuyển sang OP Output — nhặt thành phẩm cuối đóng vào khay/thùng');
  } else if (role === 'input') {
    store.updatePart(opId, { opRole: 'input', stationCode: 'IN', name: 'OP Input (Cấp phôi)' }, true);
    toast('📥 Đã chuyển sang OP Input — lấy hàng từ khay/kệ cấp lên băng tải');
  } else if (role === 'test') {
    const cur = String(sel[0].stationCode || '').trim();
    const curKey = normalizeLabelKey(cur);
    const code = (cur && curKey !== 'OUT' && curKey !== 'IN') ? cur : nextAutoStationCode('T', sel[0].x, sel[0].y, sel[0].levelId);
    store.updatePart(opId, { opRole: 'test', stationCode: code, name: `OP Test ${code}` }, true);
    toast(`🧪 Đã chuyển sang OP Test "${code}" — tự di chuyển tới khuôn/máy "${code}"`);
  } else {
    const cur = String(sel[0].stationCode || '').trim();
    const curKey = normalizeLabelKey(cur);
    const code = (cur && curKey !== 'OUT' && curKey !== 'IN') ? cur : nextAutoStationCode('A', sel[0].x, sel[0].y, sel[0].levelId);
    store.updatePart(opId, { opRole: 'station', stationCode: code, name: `OP ${code}` }, true);
    toast(`👷 Đã chuyển sang Công đoạn "${code}"`);
  }
  // Tự đồng bộ loại thùng (input / output) cho các thùng đã được tạo / link sẵn từ OP này trước khi đổi vai trò!
  const syncedKind = role === 'output' ? 'output' : role === 'input' ? 'input' : 'product';
  for (const p of store.factory.parts || []) {
    if (p.linkedOpId === opId && p.containerKind !== 'jig' && isContainerCapablePart(p)) {
      store.updatePart(p.id, { containerKind: syncedKind }, false);
    }
  }
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
});

document.getElementById('inpOpStation').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = String(e.target.value || '').trim();
  if (!raw) return;
  const sIdxSt = buildInputStreamsIndex(store.factory.parts || [], store.factory.floorMarkings || []);
  const opStreamKeySt = sIdxSt.resolvePartStream(sel[0])?.streamKey || '';
  const rt = getRoutingForLine(store.factory, opStreamKeySt);
  const rule = resolveOpRoutingRule(rt, raw, opStreamKeySt);
  if (sel[0].opRole === 'test') {
    store.updatePart(sel[0].id, { opRole: 'test', stationCode: raw, name: `OP Test ${raw}` }, true);
    updateSelToolbar();
    toast(rule.matched
      ? `🧪 Đã gán OP Test "${raw}" (${rule.inputStage} → ${rule.outputStage})`
      : `🧪 Đã gán OP Test "${raw}" — nhớ thêm vào 📋 Lưu trình nếu chưa có`);
    return;
  }
  store.updatePart(sel[0].id, { opRole: 'station', stationCode: raw, name: `OP ${raw}` }, true);
  updateSelToolbar();
  toast(rule.matched
    ? `👷 Đã gán "${raw}" (${rule.inputStage} → ${rule.outputStage})`
    : `👷 Đã gán nhãn "${raw}" — mở 📋 Lưu trình để thêm bước cho nhãn này`);
});

const commitFlowStreamField = (rawVal) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const clean = String(rawVal || '').trim().replace(/[:]+/g, '-');
  store.updatePart(sel[0].id, { flowStream: clean }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
  toast(clean ? `🔀 Đã gán luồng lưu trình "${clean}"` : '🔀 Đã đặt lại luồng tự động theo làn băng tải');
};

document.getElementById('inpOpStream')?.addEventListener('change', (e) => commitFlowStreamField(e.target.value));
document.getElementById('inpAutoInputStream')?.addEventListener('change', (e) => commitFlowStreamField(e.target.value));

function syncLiveSourceTimer(partId, nextSec) {
  for (const s of simEngine.sources || []) {
    if (s.partId === partId) {
      s.cycleSec = nextSec;
      s.timer = Math.min(s.timer, nextSec * 0.92);
    }
  }
}

function commitAutoInputSecFromToolbar(showToast = true) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCapacityFeederPart(sel[0])) return;
  const el = document.getElementById('inpAutoInputSec');
  const raw = parseFloat(String(el.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.3) return;
  const sec = Math.max(0.3, Math.min(120, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { inputCycleSec: sec }, showToast);
  syncLiveSourceTimer(sel[0].id, sec);
  if (showToast) {
    updateSelToolbar();
    toast(`Feeder cycle: ${sec}s / piece (stops when capacity reaches 0)`);
  }
}

document.getElementById('inpAutoInputSec').addEventListener('change', () => commitAutoInputSecFromToolbar(true));
document.getElementById('inpAutoInputSec').addEventListener('input', () => commitAutoInputSecFromToolbar(false));

document.getElementById('btnOpUseJig').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const next = !sel[0].useJig;
  store.updatePart(sel[0].id, {
    useJig: next,
    name: next ? 'OP Input (Cấp phôi + Jig)' : 'OP Input (Cấp phôi)'
  }, true);
  updateSelToolbar();
  toast(next ? '🔧 Input ĐÃ CHỌN chạy kèm Jig — các trạm sau thao tác trực tiếp trên băng' : 'Đã TẮT chạy Jig — các trạm sau nhặt hàng lên bàn');
});

document.getElementById('btnOpSeatToggle')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const op = sel[0];
  const currentlySeated = Boolean(op.seated || op.seatPartId);
  if (currentlySeated) {
    store.updatePart(op.id, { seated: false, seatPartId: null }, true);
    updateSelToolbar();
    toast(`🧍 ${op.name} đã đứng lên`);
    return;
  }
  // Tìm ghế trống gần nhất trong vòng 1.8m trên cùng tầng
  const lv = op.levelId || 'lv-1';
  let bestChair = null;
  let bestDist = 1800;
  for (const ch of (store.factory.parts || [])) {
    if (!isChairPart(ch) || (ch.levelId || 'lv-1') !== lv) continue;
    const taken = (store.factory.parts || []).some(o => o.id !== op.id && o.seatPartId === ch.id);
    if (taken) continue;
    const d = Math.hypot(ch.x - op.x, ch.y - op.y);
    if (d < bestDist) { bestDist = d; bestChair = ch; }
  }
  if (bestChair) {
    const hasBack = bestChair.assetId === 'STN_ESD_CHAIR_01' || bestChair.shape === 'chair' || Boolean(bestChair.traits?.seat?.has_backrest);
    store.updatePart(op.id, {
      x: bestChair.x,
      y: bestChair.y,
      z: bestChair.z || 0,
      ...(hasBack ? { rotDeg: bestChair.rotDeg || 0 } : {}),
      seatPartId: bestChair.id,
      seated: true
    }, true);
    updateSelToolbar();
    toast(`🪑 ${op.name} đã ngồi lên "${bestChair.name}"`);
  } else {
    store.updatePart(op.id, { seated: true, seatPartId: null }, true);
    updateSelToolbar();
    toast(`🪑 Đã chuyển ${op.name} sang tư thế ngồi (đặt thêm ghế dưới chân để khớp ghế)`);
  }
});

document.getElementById('btnOpReleaseJig').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const next = !sel[0].releaseJig;
  store.updatePart(sel[0].id, { releaseJig: next }, true);
  updateSelToolbar();
  toast(next ? `🔧 Đã BẬT tách & thả Jig về băng tải hồi Jig tại ${sel[0].stationCode || 'OP'}` : 'Đã TẮT thả Jig hồi');
});

document.getElementById('btnAutoUseJig').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCapacityFeederPart(sel[0])) return;
  const next = !sel[0].useJig;
  store.updatePart(sel[0].id, { useJig: next }, true);
  updateSelToolbar();
  toast(next ? 'Feeder Jig: ON' : 'Feeder Jig: OFF');
});

document.getElementById('inpContainerFlowLabel')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isContainerCapablePart(sel[0])) return;
  const lbl = String(e.target.value || '').trim().toUpperCase();
  store.updatePart(sel[0].id, { flowLabel: lbl || null }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(lbl ? `🏷️ Đã gán nhãn Flow "${lbl}" cho ${sel[0].name} (Xe có thể tìm đường tự động tới!)` : 'Đã xóa nhãn Flow');
});

document.getElementById('selVehMode')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isVehiclePart(sel[0])) return;
  const mode = e.target.value === 'manual' ? 'manual' : 'auto_flow';
  store.updatePart(sel[0].id, { vehMode: mode }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(mode === 'auto_flow'
    ? '🚛 Đã chuyển sang Flow 5S Tự tìm đường A* theo điều kiện Lưu trình Xe!'
    : '✏️ Đã chuyển sang chạy theo Tuyến vẽ tay');
});

document.getElementById('inpVehFlowLabel')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isVehiclePart(sel[0])) return;
  const lbl = String(e.target.value || '').trim().toUpperCase();
  store.updatePart(sel[0].id, { flowLabel: lbl || null }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(lbl ? `🚛 Nhãn xe: "${lbl}"` : 'Đã xóa nhãn xe (nhận mọi lệnh VX)');
});

function commitVehSpeedFromToolbar(showToast = true) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isVehiclePart(sel[0])) return;
  const raw = parseFloat(String(document.getElementById('inpVehSpeed')?.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const spd = Math.max(0.15, Math.min(8.0, Math.round(raw * 100) / 100));
  store.updatePart(sel[0].id, { vehSpeedM_s: spd }, showToast);
  if (showToast) {
    updateSelToolbar();
    toast(`⚡ Tốc độ xe "${sel[0].name}": ${spd} m/s`);
  }
}
document.getElementById('inpVehSpeed')?.addEventListener('change', () => commitVehSpeedFromToolbar(true));
document.getElementById('inpVehSpeed')?.addEventListener('input', () => commitVehSpeedFromToolbar(false));

document.getElementById('inpVehLoadSec')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isVehiclePart(sel[0])) return;
  const raw = parseFloat(String(e.target.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.2) return;
  const sec = Math.max(0.4, Math.min(60, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { vehLoadSec: sec }, true);
  updateSelToolbar();
  toast(`⏱ Thời gian nâng/hạ kiện hàng: ${sec}s`);
});

document.getElementById('btnOpenVehFlowFromSel')?.addEventListener('click', () => {
  toggleRoutingBoard(true, 'vehicle');
});

// ==================== ĐIỀU KHIỂN THANG MÁY TẢI HÀNG ĐA TẦNG (FREIGHT ELEVATOR) ====================
document.getElementById('inpElevFlowLabel')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isElevatorPart(sel[0])) return;
  const code = String(e.target.value || '').trim().toUpperCase() || 'E1';
  store.updatePart(sel[0].id, { flowLabel: code }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('selElevTargetLevel')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isElevatorPart(sel[0])) return;
  const nextLvId = String(e.target.value || '').trim();
  if (!nextLvId) return;
  store.updatePart(sel[0].id, { targetLevelId: nextLvId, cutsUpperSlab: true }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
  const evInfo = store.resolveElevatorLevels(sel[0]);
  if (evInfo?.fromLevel && evInfo?.toLevel) {
    toast(t('elev_linked_toast', {
      code: sel[0].flowLabel || 'E1',
      from: localizeLevelName(evInfo.fromLevel.name),
      to: localizeLevelName(evInfo.toLevel.name)
    }));
  }
});

document.getElementById('btnElevAddUpperLevel')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isElevatorPart(sel[0])) return;
  const p = sel[0];
  const newLv = store.addCoaxialLevel({ activateNow: false });
  store.levelViewMode = 'all';
  store.updatePart(p.id, { targetLevelId: newLv.id, cutsUpperSlab: true }, false);
  store.emit('visibility');
  renderLevelsBar();
  syncLevelContextPill();
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
  const evInfo = store.resolveElevatorLevels(p);
  toast(t('elev_linked_toast', {
    code: p.flowLabel || 'E1',
    from: localizeLevelName(evInfo?.fromLevel?.name || 'Tầng 1'),
    to: localizeLevelName(newLv.name)
  }));
});

function commitElevSpeedFromToolbar(showToast = true) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isElevatorPart(sel[0])) return;
  const raw = parseFloat(String(document.getElementById('inpElevSpeed')?.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const spd = Math.max(0.2, Math.min(4.0, Math.round(raw * 100) / 100));
  store.updatePart(sel[0].id, { elevSpeedM_s: spd }, showToast);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  if (showToast) {
    updateSelToolbar();
  }
}
document.getElementById('inpElevSpeed')?.addEventListener('change', () => commitElevSpeedFromToolbar(true));
document.getElementById('inpElevSpeed')?.addEventListener('input', () => commitElevSpeedFromToolbar(false));

function commitElevDoorSecFromToolbar(showToast = true) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isElevatorPart(sel[0])) return;
  const raw = parseFloat(String(document.getElementById('inpElevDoorSec')?.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const doorSec = Math.max(0.2, Math.min(30.0, Math.round(raw * 100) / 100));
  store.updatePart(sel[0].id, { elevDoorSec: doorSec }, showToast);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  if (showToast) {
    updateSelToolbar();
    renderRoutingBoard();
  }
}
document.getElementById('inpElevDoorSec')?.addEventListener('change', () => commitElevDoorSecFromToolbar(true));
document.getElementById('inpElevDoorSec')?.addEventListener('input', () => commitElevDoorSecFromToolbar(false));

document.getElementById('btnOpenVehFlowFromElev')?.addEventListener('click', () => {
  toggleRoutingBoard(true, 'vehicle');
});

// ==================== ĐIỀU KHIỂN ĐOÀN NGƯỜI DI CHUYỂN & GHIM ĐỊNH VỊ GOOGLE-STYLE ====================
document.getElementById('inpCrowdCode')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCrowdGroupPart(sel[0])) return;
  const code = String(e.target.value || '').trim().toUpperCase() || 'G1';
  store.updatePart(sel[0].id, { crowdCode: code, flowLabel: code }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('inpCrowdCount')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCrowdGroupPart(sel[0])) return;
  const cnt = Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 8)));
  store.updatePart(sel[0].id, { crowdCount: cnt }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('inpCrowdSpeed')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCrowdGroupPart(sel[0])) return;
  const spd = Math.max(0.3, Math.min(3.5, Math.round((parseFloat(String(e.target.value).replace(',', '.')) || 1.15) * 100) / 100));
  store.updatePart(sel[0].id, { crowdSpeedM_s: spd }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('inpCrowdGap')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCrowdGroupPart(sel[0])) return;
  const gap = Math.max(0.15, Math.min(15, Math.round((parseFloat(String(e.target.value).replace(',', '.')) || 0.85) * 100) / 100));
  store.updatePart(sel[0].id, { crowdGapSec: gap }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('btnCrowdLoop')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isCrowdGroupPart(sel[0])) return;
  const next = !Boolean(sel[0].crowdLoop);
  store.updatePart(sel[0].id, { crowdLoop: next }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('btnPlacePinFromCrowd')?.addEventListener('click', () => startPlacingWaypointPin());
document.getElementById('btnPlaceNextPin')?.addEventListener('click', () => startPlacingWaypointPin());
document.getElementById('btnOpenCrowdFlowFromSel')?.addEventListener('click', () => toggleRoutingBoard(true, 'crowd'));
document.getElementById('btnOpenCrowdFlowFromPin')?.addEventListener('click', () => toggleRoutingBoard(true, 'crowd'));

document.getElementById('inpPinCode')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isWaypointPinPart(sel[0])) return;
  const code = String(e.target.value || '').trim().toUpperCase() || 'M1';
  store.updatePart(sel[0].id, { pinCode: code, flowLabel: code }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

function commitPinRadiusFromToolbar(recordHistory = true) {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isWaypointPinPart(sel[0])) return;
  const raw = parseFloat(String(document.getElementById('inpPinRadius')?.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const rad = Math.max(0.4, Math.min(15, Math.round(raw * 100) / 100));
  store.updatePart(sel[0].id, { pinRadiusM: rad }, recordHistory);
  if (recordHistory) {
    if (workspaceMode === 'sim') simEngine.rebuildNetwork();
    updateSelToolbar();
    renderRoutingBoard();
  }
}
document.getElementById('inpPinRadius')?.addEventListener('input', () => commitPinRadiusFromToolbar(false));
document.getElementById('inpPinRadius')?.addEventListener('change', () => commitPinRadiusFromToolbar(true));

document.getElementById('inpPinDwell')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isWaypointPinPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value || '').replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const dw = Math.max(0.2, Math.min(300, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { pinDwellSec: dw }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  renderRoutingBoard();
});

document.getElementById('inpContainerCap').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isContainerCapablePart(sel[0])) return;
  const raw = Math.round(Number(e.target.value));
  if (Number.isNaN(raw) || raw < 1) return;
  const cap = Math.max(1, Math.min(9999, raw));
  store.updatePart(sel[0].id, { capacity: cap }, true);
  updateSelToolbar();
  toast(`📦 Đã đặt sức chứa cho "${sel[0].name}": ${cap} sản phẩm`);
});

document.getElementById('btnResetContainerFill').addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isContainerCapablePart(sel[0])) return;
  simEngine.resetContainer(sel[0].id);
  updateSelToolbar();
  toast(`🔄 Đã làm mới sức chứa "${sel[0].name}"`);
});

document.getElementById('selContainerKind').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isContainerCapablePart(sel[0])) return;
  const val = e.target.value;
  store.updatePart(sel[0].id, { containerKind: val === 'auto' ? null : val }, true);
  if (workspaceMode === 'sim') simEngine.rebuildNetwork();
  updateSelToolbar();
  const msg = val === 'jig'
    ? '🔧 Đã chuyển thành Khay/Xe chứa Jig'
    : val === 'input'
      ? '📥 Đã đặt là Thùng Input (Cấp phôi đầu vào)'
      : val === 'output'
        ? '📦 Đã đặt là Thùng Output (Thu thành phẩm)'
        : val === 'product'
          ? '📦 Đã chuyển thành Khay Phôi/Thành phẩm'
          : 'Đã đặt phân loại Tự động';
  toast(msg);
});

document.getElementById('selMachineMode')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isFlexibleMachinePart(sel[0])) return;
  const mode = ['auto', 'inline', 'offline'].includes(e.target.value) ? e.target.value : 'auto';
  store.updatePart(sel[0].id, { machineMode: mode }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  const modeTxt = mode === 'inline' ? 'Trên chuyền (Inline)' : mode === 'offline' ? 'Ngoài chuyền (Offline)' : 'Tự động nhận diện';
  toast(`⚙ Chế độ máy: ${modeTxt}`);
});

document.getElementById('inpTestCode').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isTestEquipmentPart(sel[0])) return;
  const tCode = String(e.target.value || '').trim();
  store.updatePart(sel[0].id, { testCode: tCode || null }, true);
  simEngine.rebuildNetwork();
  updateSelToolbar();
  toast(tCode ? `⚙ Đã gán mã "${tCode}" cho thiết bị` : 'Đã bỏ mã công đoạn của thiết bị');
});

document.getElementById('inpTestHandling').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isTestEquipmentPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.2) return;
  const sec = Math.max(0.2, Math.min(60, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { handlingTimeSec: sec }, true);
  updateSelToolbar();
  toast(`✋ Thời gian thao tác máy: ${sec}s`);
});

document.getElementById('inpTestTime').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isTestEquipmentPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.4) return;
  const sec = Math.max(0.4, Math.min(300, Math.round(raw * 10) / 10));
  const patch = { testTimeSec: sec };
  if (sel[0].cycleTimeSec != null || sel[0]._effectiveMachineMode === 'inline') patch.cycleTimeSec = sec;
  store.updatePart(sel[0].id, patch, true);
  updateSelToolbar();
  toast(`⏱ Chu kỳ máy: ${sec}s`);
});

document.getElementById('btnGlueTankQuick')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];
  const nextOn = !Boolean(p.glueTankOn);
  store.updatePart(p.id, { glueTankOn: nextOn }, true);
  updateSelToolbar();
  const accPanelEl = document.getElementById('accPanel');
  if (accPanelEl && !accPanelEl.classList.contains('hidden')) {
    const fresh = store.factory.parts.find(x => x.id === p.id);
    if (fresh) renderAccPanel(fresh);
  }
});

document.getElementById('inpTestEff')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isTestEquipmentPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw)) return;
  const effPct = Math.max(10, Math.min(200, Math.round(raw)));
  store.updatePart(sel[0].id, { efficiencyPct: effPct }, true);
  const ts = simEngine.testStations?.get(sel[0].id);
  if (ts) ts.efficiencyPct = effPct;
  updateSelToolbar();
  toast(`Machine efficiency: ${effPct}%`);
});

document.getElementById('inpTestFail')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isTestEquipmentPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw)) return;
  const failPct = Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { failRatePct: failPct }, true);
  const ts = simEngine.testStations?.get(sel[0].id);
  if (ts) ts.failRatePct = failPct;
  updateSelToolbar();
  toast(`Machine fail rate: ${failPct}%`);
});

document.getElementById('inpRoofLabel')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const txt = String(e.target.value || '').trim();
  store.updatePart(sel[0].id, { roofLabel: txt || null }, true);
  updateSelToolbar();
  toast(txt ? `Roof label: "${txt}"` : 'Cleared roof label');
});

document.getElementById('inpRoofLabelRot')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw)) return;
  const rotDeg = (((Math.round(raw) % 360) + 360) % 360);
  store.updatePart(sel[0].id, { roofLabelRot: rotDeg }, true);
  updateSelToolbar();
  toast(`Roof text angle: ${rotDeg}°`);
});

document.getElementById('btnRotRoofLabel')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const nextRot = ((((Number(sel[0].roofLabelRot) || 0) + 90) % 360) + 360) % 360;
  store.updatePart(sel[0].id, { roofLabelRot: nextRot }, true);
  updateSelToolbar();
  toast(`Roof text rotated to ${nextRot}°`);
});

document.getElementById('btnClearRoofLabel')?.addEventListener('click', () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  store.updatePart(sel[0].id, { roofLabel: null }, true);
  updateSelToolbar();
  toast('Cleared roof label');
});

document.getElementById('inpOpCt').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw <= 0) return;
  const ct = Math.max(0.2, Math.min(120, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { cycleTimeSec: ct }, true);
  updateSelToolbar();
  toast(`Cycle time for ${sel[0].stationCode || 'Operator'}: ${ct}s`);
});

document.getElementById('inpOpEff')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw)) return;
  const effPct = Math.max(10, Math.min(200, Math.round(raw)));
  store.updatePart(sel[0].id, { efficiencyPct: effPct }, true);
  updateSelToolbar();
  toast(`Operator efficiency: ${effPct}%`);
});

document.getElementById('inpOpFail')?.addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw)) return;
  const failPct = Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { failRatePct: failPct }, true);
  updateSelToolbar();
  toast(`Operator fail rate: ${failPct}%`);
});

document.getElementById('inpOpPickTime').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.1) return;
  const sec = Math.max(0.1, Math.min(60, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { pickTimeSec: sec }, true);
  updateSelToolbar();
  toast(`⏱ Thời gian lấy lên cho ${sel[0].stationCode || 'OP'}: ${sec}s`);
});

document.getElementById('inpOpPlaceTime').addEventListener('change', (e) => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isOperatorPart(sel[0])) return;
  const raw = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isNaN(raw) || raw < 0.1) return;
  const sec = Math.max(0.1, Math.min(60, Math.round(raw * 10) / 10));
  store.updatePart(sel[0].id, { placeTimeSec: sec }, true);
  updateSelToolbar();
  toast(`⏱ Thời gian đặt xuống cho ${sel[0].stationCode || 'OP'}: ${sec}s`);
});

// ==================== BẢNG NGỮ CẢNH CHUỘT PHẢI (PHỤ KIỆN BĂNG TẢI & THUỘC TÍNH THIẾT BỊ) ====================
function hideAccPanel() {
  if (!accPanel || accPanel.classList.contains('hidden')) return;
  accPanel.classList.add('hidden');
  if (typeof scene3d !== 'undefined' && scene3d) {
    scene3d.requestRender?.();
  }
}

function openAccPanelAt(part, clientX = null, clientY = null) {
  if (!part) return;
  renderAccPanel(part);
  const isCompactConv = accPanel.classList.contains('acc-compact-conv');
  const fallbackW = isCompactConv ? 476 : 364;
  const fallbackH = isCompactConv ? 430 : 400;
  accPanel.classList.add('ctx-pos');
  accPanel.classList.remove('hidden');
  const accEntry = popups.windows.get('acc');
  if (accEntry) accEntry.customMoved = false;
  if (clientX !== null && clientY !== null) {
    // Mở chuột phải trực tiếp -> đặt sát con chuột & ẩn #selToolbar để không bao giờ đè nhau
    hideSelToolbar();
    popups.placeNearCursor(accPanel, clientX, clientY, {
      excludeIds: ['acc', 'sel'],
      fallbackW,
      fallbackH,
      gap: 16
    });
  } else if (!selToolbar.classList.contains('hidden')) {
    // Mở từ nút Phụ kiện / Khay liệu bên trong #selToolbar -> xếp gọn ngay bên cạnh không đè nhau!
    popups.placeBesidePanel(accPanel, selToolbar, {
      fallbackW,
      fallbackH,
      gap: 12,
      hideSiblingIfTight: true
    });
  } else {
    popups.placeCentered(accPanel, { fallbackW, fallbackH });
  }
  popups.bringToFront('acc');
  if (typeof scene3d !== 'undefined' && scene3d) {
    scene3d.requestRender?.();
  }
}

const OP_ACCESSORY_SPAWN_PRESETS = [
  {
    key: 'esd_bin',
    label: '+ Hộp linh kiện nhỏ',
    desc: '42×30cm · Vừa rãnh & thái bản',
    assetId: 'CNT_ESD_BIN_01',
    fallback: { tplId: 'asset:CNT_ESD_BIN_01', assetId: 'CNT_ESD_BIN_01', groupId: 1, shape: 'tote', name: 'Hộp linh kiện ESD', codePrefix: 'CNT', layer: '6_STORAGE', color: '#1e293b', l: 420, w: 300, h: 240, stackable: true, canSupportTop: true }
  },
  {
    key: 'esd_tray',
    label: '+ Khay nhựa đựng liệu',
    desc: '48×36cm · Đặt thái bản / bàn',
    assetId: 'CNT_ESD_TRAY_01',
    fallback: { tplId: 'asset:CNT_ESD_TRAY_01', assetId: 'CNT_ESD_TRAY_01', groupId: 1, shape: 'tote', name: 'Khay nhựa đựng liệu', codePrefix: 'CNT', layer: '6_STORAGE', color: '#0f172a', l: 480, w: 360, h: 140, stackable: true, canSupportTop: true }
  },
  {
    key: 'jig_tray',
    label: '+ Khay chứa Jig',
    desc: '48×36cm · Tự gán loại Jig',
    assetId: 'CNT_ESD_TRAY_01',
    containerKind: 'jig',
    customName: 'Khay chứa Jig',
    fallback: { tplId: 'asset:CNT_ESD_TRAY_01', assetId: 'CNT_ESD_TRAY_01', groupId: 1, shape: 'tote', name: 'Khay chứa Jig', codePrefix: 'JIG', layer: '6_STORAGE', color: '#475569', l: 480, w: 360, h: 140, stackable: true, canSupportTop: true }
  },
  {
    key: 'klt_tote',
    label: '+ Thùng liệu KLT',
    desc: '60×40cm · Xếp chồng được',
    assetId: 'CNT_TOTE_KLT_01',
    fallback: { tplId: 'asset:CNT_TOTE_KLT_01', assetId: 'CNT_TOTE_KLT_01', groupId: 1, shape: 'tote', name: 'Thùng nhựa KLT', codePrefix: 'CNT', layer: '6_STORAGE', color: '#2563eb', l: 600, w: 400, h: 280, stackable: true, canSupportTop: true }
  },
  {
    key: 'carton_box',
    label: '+ Thùng Carton',
    desc: '60×40cm · Đóng gói / chứa hàng',
    tplId: 'lg-carton',
    fallback: { tplId: 'lg-carton', groupId: 1, shape: 'carton', name: 'Thùng Carton', codePrefix: 'CTN', layer: '6_STORAGE', color: '#ca8a04', l: 600, w: 400, h: 380, stackable: true, canSupportTop: true }
  },
  {
    key: 'pallet_plastic',
    label: '+ Pallet Nhựa (Xe nâng/AMR)',
    desc: '1.2×1.0m · Gán P1 cho AGV/AMR lấy',
    assetId: 'CNT_PALLET_PLASTIC_01',
    fallback: { tplId: 'asset:CNT_PALLET_PLASTIC_01', assetId: 'CNT_PALLET_PLASTIC_01', groupId: 1, shape: 'pallet', name: 'Pallet Nhựa tải nặng HDPE', codePrefix: 'PLT', layer: '6_STORAGE', color: '#1d63d2', l: 1200, w: 1000, h: 150, stackable: true, canSupportTop: true }
  },
  {
    key: 'pallet_wood',
    label: '+ Pallet Gỗ ISO (Xe nâng)',
    desc: '1.2×1.0m · 4 hướng đút càng nâng',
    assetId: 'CNT_PALLET_WOOD_01',
    fallback: { tplId: 'asset:CNT_PALLET_WOOD_01', assetId: 'CNT_PALLET_WOOD_01', groupId: 1, shape: 'pallet', name: 'Pallet Gỗ ISO 4 hướng', codePrefix: 'PLT', layer: '6_STORAGE', color: '#c28e56', l: 1200, w: 1000, h: 150, stackable: true, canSupportTop: true }
  },
  {
    key: 'pallet_cage',
    label: '+ Pallet Lồng thép',
    desc: '1.2×1.0×0.9m · Lồng lưới chứa hàng',
    assetId: 'CNT_PALLET_CAGE_01',
    fallback: { tplId: 'asset:CNT_PALLET_CAGE_01', assetId: 'CNT_PALLET_CAGE_01', groupId: 1, shape: 'pallet', name: 'Pallet Lồng thép gấp gọn', codePrefix: 'PLT', layer: '6_STORAGE', color: '#94a3b8', l: 1200, w: 1000, h: 900, stackable: true, canSupportTop: true }
  },
  {
    key: 'esd_cart',
    label: '+ Xe đẩy khay ESD',
    desc: '90×60cm · Đặt cạnh OP',
    assetId: 'STR_ESD_CART_01',
    fallback: { tplId: 'asset:STR_ESD_CART_01', assetId: 'STR_ESD_CART_01', groupId: 8, shape: 'rack', name: 'Xe đẩy khay ESD', codePrefix: 'STR', layer: '6_STORAGE', color: '#0d9488', l: 900, w: 600, h: 880, stackable: false, canSupportTop: true }
  }
];

function findFreePlacementOnLinkedPallets(candTpl, linkedPallets, levelId, excludeIds = new Set()) {
  const scopedParts = (store.factory.parts || []).filter(p => !levelId || (p.levelId || 'lv-1') === levelId);
  return computeAutoStackSlotOnLinkedPallets(candTpl, linkedPallets, scopedParts, excludeIds);
}

function spawnLinkedContainerForOp(opPart, preset) {
  const catalog = store.getAllCatalog();
  const baseTpl = (preset.assetId && catalog.find(t => t.assetId === preset.assetId)) ||
                  (preset.tplId && catalog.find(t => t.tplId === preset.tplId)) ||
                  preset.fallback;
  const tpl = {
    ...baseTpl,
    name: preset.customName || baseTpl.name
  };

  const levelId = opPart.levelId || store.activeLevelId || 'lv-1';
  const th = degToRad(opPart.rotDeg || 0);
  // Hướng mặt OP (+Z front): (-sin(th), +cos(th)), bên phải OP (+X): (+cos(th), +sin(th))
  const fx = -Math.sin(th), fy = Math.cos(th);
  const rx = Math.cos(th), ry = Math.sin(th);

  let chosenPos = null;

  // 0. Nếu OP đã link với Pallet trước đó: tự động đặt vật chứa sinh sau (Carton, KLT, Hộp/Khay) lên đúng mặt Pallet đã link!
  const isSpawningPalletOrRack = isPalletLikePart(tpl) || tpl.shape === 'rack' || tpl.assetId === 'STR_ESD_CART_01';
  if (!isSpawningPalletOrRack) {
    const linkedPallets = (store.factory.parts || []).filter(p =>
      p &&
      p.linkedOpId === opPart.id &&
      (p.levelId || 'lv-1') === levelId &&
      isPalletLikePart(p) &&
      p.assetId !== 'CNT_PALLET_CAGE_01' &&
      store.getPartDisplayState(p) !== 'hidden'
    );
    if (linkedPallets.length > 0) {
      chosenPos = findFreePlacementOnLinkedPallets(tpl, linkedPallets, levelId, new Set());
    }
  }

  // 1. Ưu tiên đặt khay nhỏ lên Thái bản / Rãnh nhỏ / Mặt bàn ngay trước mặt OP nếu còn chỗ trống!
  if (!chosenPos && (tpl.l || 600) <= 650 && (tpl.h || 300) <= 450) {
    const frontX = opPart.x + fx * 650;
    const frontY = opPart.y + fy * 650;
    const nearbySupports = (store.factory.parts || [])
      .filter(p => p.id !== opPart.id && (p.levelId || 'lv-1') === levelId && store.getPartDisplayState(p) !== 'hidden')
      .map(p => ({ p, d: Math.hypot(p.x - frontX, p.y - frontY) }))
      .filter(x => x.d <= Math.max(x.p.l, x.p.w) * 0.65 + 1100)
      .sort((a, b) => a.d - b.d);

    const lateralOffsets = [0, 220, -220, 480, -480, 960, -960];
    for (const { p: sup } of nearbySupports) {
      const surfaces = getPartSupportSurfaces(sup);
      if (!surfaces.length) continue;
      const rackTiers = surfaces.filter(s => s.kind === 'rack_tier');
      const tierPrefs = rackTiers.length >= 2
        ? [...rackTiers.keys()].reverse() // Ưu tiên đặt từ tầng trên vừa tầm tay OP xuống tầng giữa -> tầng dưới!
        : [null];
      for (const tierPref of tierPrefs) {
        for (const off of lateralOffsets) {
          const probe = { x: frontX + rx * off, y: frontY + ry * off };
          const candProbe = { ...tpl, id: '__spawn_cand__', levelId, x: Math.round(probe.x), y: Math.round(probe.y), z: 0, rotDeg: opPart.rotDeg || 0 };
          const hit = findStackingSupport(candProbe, new Set(), probe, false, null, 0, tierPref);
          if (hit && hit.support.id === sup.id) {
            const testCand = { ...candProbe, x: hit.x, y: hit.y, z: hit.topZ, rotDeg: hit.rotDeg, supportPartId: sup.id };
            if (!findBlocker(testCand, new Set(), sup.id)) {
              chosenPos = { x: hit.x, y: hit.y, z: hit.topZ, rotDeg: hit.rotDeg, supportPartId: sup.id, surfaceLabel: hit.surface?.label || sup.name };
              break;
            }
          }
        }
        if (chosenPos) break;
      }
      if (chosenPos) break;
    }
  }

  // 2. Nếu chưa đặt trên mặt bàn/thái bản -> đặt gọn trên sàn ngay bên tay phải/trái hoặc trước xéo OP
  if (!chosenPos) {
    const offsets = [
      [780, 120], [-780, 120], [820, -420], [-820, -420],
      [1150, 220], [-1150, 220], [0, -880], [1350, -300], [-1350, -300]
    ];
    for (const [sideMm, fwdMm] of offsets) {
      const wx = snapToGrid(opPart.x + rx * sideMm + fx * fwdMm, 100);
      const wy = snapToGrid(opPart.y + ry * sideMm + fy * fwdMm, 100);
      const testCand = { ...tpl, id: '__spawn_cand__', levelId, x: wx, y: wy, z: 0, rotDeg: opPart.rotDeg || 0 };
      if (!findBlocker(testCand, new Set())) {
        chosenPos = { x: wx, y: wy, z: 0, rotDeg: opPart.rotDeg || 0, supportPartId: null, surfaceLabel: 'sàn cạnh OP' };
        break;
      }
    }
  }

  if (!chosenPos) {
    chosenPos = {
      x: Math.round(opPart.x + rx * 950),
      y: Math.round(opPart.y + ry * 950),
      z: 0,
      rotDeg: opPart.rotDeg || 0,
      supportPartId: null,
      surfaceLabel: 'cạnh OP'
    };
  }

  const z = zoneAt(chosenPos.x, chosenPos.y);
  const zoneId = z ? z.id : (opPart.zoneId || store.activeZoneId);
  const inferredKind = preset.containerKind || (
    opPart.opRole === 'output'
      ? 'output'
      : opPart.opRole === 'input'
        ? 'input'
        : opPart.opRole === 'packing'
          ? 'storage'
          : 'product'
  );

  const created = store.addPart(tpl, {
    x: chosenPos.x,
    y: chosenPos.y,
    z: chosenPos.z,
    rotDeg: chosenPos.rotDeg,
    levelId,
    zoneId,
    lineId: opPart.lineId || lineForZone(zoneId),
    linkedOpId: opPart.id,
    containerKind: inferredKind,
    ...(chosenPos.supportPartId ? { supportPartId: chosenPos.supportPartId } : {})
  });

  // Giữ chọn OP để người dùng có thể gọi tiếp khay khác & thấy ngay đường Link xanh trên 3D!
  store.selectedIds = new Set([opPart.id]);
  store.emit('selection');
  renderAccPanel(opPart);
  toast(`🔗 Đã gọi "${created.name}" (${chosenPos.surfaceLabel}) & Link với ${opPart.name} — kéo di chuyển tự do!`);
}

function renderAccPanel(part) {
  const box = document.getElementById('accRows');
  if (!box || !part) return;
  const titleEl = document.getElementById('accTitleText');
  const subEl = document.getElementById('accSubText');
  const quickEl = document.getElementById('accQuickPresets');
  const saveBtn = document.getElementById('btnSaveAccPreset');

  const isConv = isConfigurableConveyor(part);
  const isOp = isOperatorPart(part);
  const isReturn = Boolean(part.assetId === 'CNV_JIG_RETURN_01' || part.traits?.is_return_conveyor);
  box.innerHTML = '';

  if (quickEl) quickEl.classList.toggle('hidden', !isConv);
  if (saveBtn) saveBtn.classList.toggle('hidden', !isConv);
  accPanel.classList.toggle('acc-compact-conv', false);

  if (!isConv) {
    const eff = getEffectiveContract(part);
    if (titleEl) {
      titleEl.textContent = isOp
        ? `OP — ${part.stationCode || getLocalizedAssetName(part, true) || 'OP'}`
        : (part.roofLabel || getLocalizedAssetName(part, false) || part.name || part.assetId || t('tab_equipment'));
    }
    if (subEl) {
      subEl.classList.remove('hidden');
      subEl.textContent = isOp
        ? t('acc_facing', { deg: Math.round(part.rotDeg || 0) })
        : `${fmtM(part.l)} × ${fmtM(part.w)} × ${fmtM(part.h)} m`;
    }

    const supportsSmtFeeders = Boolean(
      part.assetId === 'MCH_PICK_PLACE_01' ||
      eff?.traits?.supports_smt_feeder_acc
    );
    if (supportsSmtFeeders) {
      const feederBar = document.createElement('div');
      feederBar.className = 'acc-chip-bar';
      const mkFeederChip = (propKey, i18nKey) => {
        const isOn = Boolean(part[propKey]);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.dataset.accToggle = propKey;
        chip.className = `acc-toggle-chip${isOn ? ' on' : ''}`;
        chip.innerHTML = `<span class="acc-chip-dot"></span><span>${_escRes(t(i18nKey))}</span>`;
        chip.addEventListener('click', () => {
          store.updatePart(part.id, { [propKey]: !isOn }, true);
          const fresh = store.factory.parts.find(x => x.id === part.id);
          updateSelToolbar();
          if (fresh) renderAccPanel(fresh);
        });
        return chip;
      };
      feederBar.appendChild(mkFeederChip('smtFeederFront', 'acc_smt_feeder_front'));
      feederBar.appendChild(mkFeederChip('smtFeederRear', 'acc_smt_feeder_rear'));
      box.appendChild(feederBar);
    }

    const supportsGlueTanks = Boolean(
      part.assetId === 'MCH_GLUE_SEMI_DUAL_01' ||
      part.assetId === 'MCH_GLUE_SEMI_SINGLE_01' ||
      eff?.traits?.supports_glue_tank_acc
    );
    if (supportsGlueTanks) {
      const glueBar = document.createElement('div');
      glueBar.className = 'acc-chip-bar';
      const isTankOn = Boolean(part.glueTankOn);
      const chipTank = document.createElement('button');
      chipTank.type = 'button';
      chipTank.dataset.accToggle = 'glueTankOn';
      chipTank.className = `acc-toggle-chip${isTankOn ? ' on' : ''}`;
      chipTank.innerHTML = `<span class="acc-chip-dot"></span><span>${_escRes(t('acc_glue_tanks'))}</span>`;
      chipTank.addEventListener('click', () => {
        store.updatePart(part.id, { glueTankOn: !isTankOn }, true);
        const fresh = store.factory.parts.find(x => x.id === part.id);
        updateSelToolbar();
        if (fresh) renderAccPanel(fresh);
      });
      glueBar.appendChild(chipTank);

      if (isTankOn) {
        const curSide = part.glueTankSide === 'left' ? 'left' : 'right';
        const chipSide = document.createElement('button');
        chipSide.type = 'button';
        chipSide.className = 'acc-toggle-chip on';
        chipSide.innerHTML = `<span>⇄ ${_escRes(curSide === 'left' ? t('acc_glue_side_l') : t('acc_glue_side_r'))}</span>`;
        chipSide.addEventListener('click', () => {
          store.updatePart(part.id, { glueTankSide: curSide === 'left' ? 'right' : 'left' }, true);
          const fresh = store.factory.parts.find(x => x.id === part.id);
          if (fresh) renderAccPanel(fresh);
        });
        glueBar.appendChild(chipSide);
      }
      box.appendChild(glueBar);
    }

    const actions = document.createElement('div');
    actions.className = 'acc-action-grid';
    const addAction = (label, icoName, fn, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `acc-action-btn ${cls}`.trim();
      b.innerHTML = `${iconSvg(icoName, 'ico sm')} <span>${_escRes(label)}</span>`;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    addAction(isOp ? t('acc_act_rot_face') : t('acc_act_rot90'), 'rotateCw', () => {
      rotateSelected();
      const fresh = store.factory.parts.find(x => x.id === part.id);
      if (fresh) renderAccPanel(fresh);
    });
    addAction(t('duplicate'), 'copy', () => { copySelected(); });
    addAction(t('acc_act_zoom'), 'maximize', () => { scene3d.frameVisibleOrSelected(true, false); });
    const tierHostInfo = getMultiTierHostInfo(part);
    if (tierHostInfo) {
      const curT = tierHostInfo.tiers[tierHostInfo.currentTierIndex];
      addAction(t('acc_act_tier', { cur: curT?.tierIndex + 1 || 1, tot: tierHostInfo.tiers.length }), 'layers', () => {
        cycleSelectedPartTier(part);
      });
    }
    if (part.stackable || part.canSupportTop) {
      addAction(t('acc_act_stack1'), 'layers', () => {
        const created = store.stackOneOnSelected();
        if (created) toast(`+${fmtM(created.z)}m`);
      });
    }
    if (isVehiclePart(part)) {
      addAction(t('acc_act_veh_flow'), 'workflow', () => {
        accPanel.classList.add('hidden');
        toggleRoutingBoard(true, 'vehicle');
      });
      addAction(t('acc_act_draw_route'), 'route', () => {
        accPanel.classList.add('hidden');
        store.updatePart(part.id, { vehMode: 'manual' }, false);
        startVehRouteDraft(part);
      });
    }
    addAction(t('acc_act_delete'), 'trash', () => {
      accPanel.classList.add('hidden');
      deleteSelected();
    }, 'danger');
    box.appendChild(actions);

    const addPropInput = (label, type, val, attrs, onCommit) => {
      const row = document.createElement('div');
      row.className = 'acc-prop-row';
      const lbl = document.createElement('label');
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = type;
      inp.value = String(val ?? '');
      Object.entries(attrs || {}).forEach(([k, v]) => inp.setAttribute(k, String(v)));
      inp.addEventListener('change', () => onCommit(inp.value));
      row.appendChild(lbl);
      row.appendChild(inp);
      box.appendChild(row);
    };

    if (isOp) {
      addPropInput(t('acc_lbl_station_code'), 'text', part.stationCode || 'A1', {}, (v) => {
        const code = String(v).trim().toUpperCase() || 'A1';
        store.updatePart(part.id, { stationCode: code, name: `OP ${code}` }, true);
      });
      addPropInput(t('acc_lbl_cycle_s'), 'number', part.cycleTimeSec || 2.6, { min: 0.2, max: 120, step: 0.1 }, (v) => {
        const ct = Math.max(0.2, Math.min(120, Number(v) || 2.6));
        store.updatePart(part.id, { cycleTimeSec: ct, manualCycleTime: true }, true);
      });
      addPropInput(t('acc_lbl_eff_pct'), 'number', part.efficiencyPct ?? 100, { min: 10, max: 200, step: 5 }, (v) => {
        const effPct = Math.max(10, Math.min(200, Math.round(Number(v) || 100)));
        store.updatePart(part.id, { efficiencyPct: effPct }, true);
        updateSelToolbar();
      });
      addPropInput(t('acc_lbl_fail_pct'), 'number', part.failRatePct ?? 0, { min: 0, max: 100, step: 1 }, (v) => {
        const failPct = Math.max(0, Math.min(100, Math.round((Number(v) || 0) * 10) / 10));
        store.updatePart(part.id, { failRatePct: failPct }, true);
        updateSelToolbar();
      });

      const spawnTitle = document.createElement('div');
      spawnTitle.className = 'op-acc-sec-title';
      spawnTitle.textContent = t('acc_op_spawn_title');
      box.appendChild(spawnTitle);

      const spawnGrid = document.createElement('div');
      spawnGrid.className = 'op-spawn-grid';
      for (const preset of OP_ACCESSORY_SPAWN_PRESETS) {
        const pLoc = getLocalizedOpPreset(preset.key, preset);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'op-spawn-btn';
        btn.innerHTML = `<b>${_escRes(pLoc.label)}</b><small>${_escRes(pLoc.desc)}</small>`;
        btn.addEventListener('click', () => {
          const freshOp = (store.factory.parts || []).find(x => x.id === part.id) || part;
          spawnLinkedContainerForOp(freshOp, preset);
        });
        spawnGrid.appendChild(btn);
      }
      box.appendChild(spawnGrid);

      const allContainers = (store.factory.parts || []).filter(p =>
        isContainerCapablePart(p) && (p.levelId || 'lv-1') === (part.levelId || 'lv-1')
      );
      const linkedHere = allContainers.filter(c => c.linkedOpId === part.id);

      const linkedTitle = document.createElement('div');
      linkedTitle.className = 'op-acc-sec-title';
      linkedTitle.textContent = t('acc_op_linked_title', { n: linkedHere.length });
      box.appendChild(linkedTitle);

      const linkedList = document.createElement('div');
      linkedList.className = 'op-linked-list';
      if (!linkedHere.length) {
        const empty = document.createElement('div');
        empty.className = 'op-linked-item';
        empty.style.color = 'var(--muted)';
        empty.textContent = t('acc_op_linked_empty');
        linkedList.appendChild(empty);
      } else {
        for (const cnt of linkedHere) {
          const item = document.createElement('div');
          item.className = 'op-linked-item';
          const cap = Math.max(1, Math.round(Number(cnt.capacity) || getDefaultContainerCapacity(cnt)));
          const nameSpan = document.createElement('span');
          nameSpan.className = 'op-linked-name';
          const kindTag = cnt.containerKind === 'jig' ? '[JIG] ' : cnt.containerKind === 'output' ? '[OUT] ' : '';
          nameSpan.textContent = `${kindTag}${getLocalizedAssetName(cnt, true) || cnt.name} (${cap} ${t('pcs')})`;

          const acts = document.createElement('div');
          acts.className = 'op-linked-acts';

          const btnFocus = document.createElement('button');
          btnFocus.type = 'button';
          btnFocus.className = 'op-mini-btn';
          btnFocus.textContent = t('acc_btn_select');
          btnFocus.addEventListener('click', () => {
            store.selectedIds = new Set([cnt.id]);
            store.emit('selection');
          });

          const btnUnlink = document.createElement('button');
          btnUnlink.type = 'button';
          btnUnlink.className = 'op-mini-btn danger';
          btnUnlink.textContent = t('acc_btn_unlink');
          btnUnlink.addEventListener('click', () => {
            store.updatePart(cnt.id, { linkedOpId: null }, true);
            renderAccPanel(part);
          });

          acts.appendChild(btnFocus);
          acts.appendChild(btnUnlink);
          item.appendChild(nameSpan);
          item.appendChild(acts);
          linkedList.appendChild(item);
        }
      }
      box.appendChild(linkedList);

      const nearbyUnlinked = allContainers
        .filter(c => !c.linkedOpId)
        .map(c => ({ c, d: Math.hypot(c.x - part.x, c.y - part.y) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 5);
      if (nearbyUnlinked.length) {
        const nearTitle = document.createElement('div');
        nearTitle.className = 'op-acc-sec-title';
        nearTitle.textContent = t('acc_op_near_title');
        box.appendChild(nearTitle);

        const nearList = document.createElement('div');
        nearList.className = 'op-linked-list';
        for (const { c, d } of nearbyUnlinked) {
          const item = document.createElement('div');
          item.className = 'op-linked-item';
          const nameSpan = document.createElement('span');
          nameSpan.className = 'op-linked-name';
          nameSpan.textContent = `${getLocalizedAssetName(c, true) || c.name} · ${t('acc_dist_m', { m: (d / 1000).toFixed(1) })}`;

          const btnLink = document.createElement('button');
          btnLink.type = 'button';
          btnLink.className = 'op-mini-btn';
          btnLink.textContent = `🔗 ${t('acc_btn_link')}`;
          btnLink.addEventListener('click', () => {
            const patch = { linkedOpId: part.id };
            const isPalOrRack = isPalletLikePart(c) || c.shape === 'rack' || c.assetId === 'STR_ESD_CART_01';
            if (!isPalOrRack && !c.supportPartId) {
              const lvId = part.levelId || 'lv-1';
              const opLinkedPallets = (store.factory.parts || []).filter(p =>
                p &&
                p.id !== c.id &&
                p.linkedOpId === part.id &&
                (p.levelId || 'lv-1') === lvId &&
                isPalletLikePart(p) &&
                p.assetId !== 'CNT_PALLET_CAGE_01' &&
                store.getPartDisplayState(p) !== 'hidden'
              );
              if (opLinkedPallets.length > 0) {
                const slot = findFreePlacementOnLinkedPallets(c, opLinkedPallets, lvId, new Set([c.id]));
                if (slot) {
                  patch.x = slot.x;
                  patch.y = slot.y;
                  patch.z = slot.z;
                  patch.rotDeg = slot.rotDeg;
                  patch.supportPartId = slot.supportPartId;
                }
              }
            }
            store.updatePart(c.id, patch, true);
            renderAccPanel(part);
          });
          item.appendChild(nameSpan);
          item.appendChild(btnLink);
          nearList.appendChild(item);
        }
        box.appendChild(nearList);
      }
      return;
    }

    if (isRoofNameEligiblePart(part)) {
      addPropInput(t('acc_lbl_roof_label'), 'text', part.roofLabel || '', { placeholder: 'AOI-01 / Reflow 1' }, (v) => {
        const txt = String(v || '').trim();
        store.updatePart(part.id, { roofLabel: txt || null }, true);
        updateSelToolbar();
      });
      addPropInput(t('acc_lbl_roof_angle'), 'number', (((Number(part.roofLabelRot) || 0) % 360) + 360) % 360, { min: 0, max: 359, step: 15 }, (v) => {
        const rotDeg = (((Math.round(Number(v) || 0) % 360) + 360) % 360);
        store.updatePart(part.id, { roofLabelRot: rotDeg }, true);
        updateSelToolbar();
      });
    }

    if (isCapacityFeederPart(part)) {
      const curInSec = Number(part.inputCycleSec || eff.traits?.auto_input?.cycle_time_s || 2.5);
      addPropInput(t('acc_lbl_feed_cycle'), 'number', curInSec, { min: 0.3, max: 120, step: 0.1 }, (v) => {
        const sec = Math.max(0.3, Math.min(120, Math.round((Number(v) || curInSec) * 10) / 10));
        store.updatePart(part.id, { inputCycleSec: sec }, true);
        syncLiveSourceTimer(part.id, sec);
      });
    }

    if (Boolean(eff.traits?.processor) && !isOperatorPart(part)) {
      const curProcSec = Number(part.cycleTimeSec || eff.traits?.processor?.cycle_time_s || 3.0);
      addPropInput(t('acc_lbl_mch_cycle'), 'number', curProcSec, { min: 0.2, max: 300, step: 0.2 }, (v) => {
        const sec = Math.max(0.2, Math.min(300, Math.round((Number(v) || curProcSec) * 10) / 10));
        store.updatePart(part.id, { cycleTimeSec: sec, manualCycleTime: true }, true);
      });
    }

    if (isVehiclePart(part)) {
      const curSpd = Number(part.vehSpeedM_s ?? eff.traits?.locomotion?.speed_m_s ?? 1.2);
      addPropInput(t('acc_lbl_veh_label'), 'text', part.flowLabel || '', { placeholder: 'V1' }, (v) => {
        const lbl = String(v || '').trim().toUpperCase();
        store.updatePart(part.id, { flowLabel: lbl || null }, true);
      });
      addPropInput(t('acc_lbl_veh_speed'), 'number', curSpd, { min: 0.2, max: 8, step: 0.1 }, (v) => {
        const spd = Math.max(0.15, Math.min(8, Math.round((Number(v) || curSpd) * 100) / 100));
        store.updatePart(part.id, { vehSpeedM_s: spd }, true);
      });
      addPropInput(t('acc_lbl_veh_lift'), 'number', part.vehLoadSec ?? 2.5, { min: 0.4, max: 60, step: 0.2 }, (v) => {
        const sec = Math.max(0.4, Math.min(60, Number(v) || 2.5));
        store.updatePart(part.id, { vehLoadSec: sec }, true);
      });
    }

    if (isContainerCapablePart(part)) {
      addPropInput(t('acc_lbl_flow_label'), 'text', part.flowLabel || '', { placeholder: 'P0, P1, P2, C' }, (v) => {
        const lbl = String(v || '').trim().toUpperCase();
        store.updatePart(part.id, { flowLabel: lbl || null }, true);
      });
      const cap = Math.max(1, Math.round(Number(part.capacity) || getDefaultContainerCapacity(part)));
      const liveCntAcc = simEngine.containers.get(part.id);
      const statRow = document.createElement('div');
      statRow.className = 'acc-prop-row';
      const statLbl = document.createElement('label');
      statLbl.textContent = isPalletLikePart(part) ? t('acc_lbl_pallet_total') : t('acc_lbl_cur_stored');
      const statVal = document.createElement('span');
      statVal.id = 'accLiveContainerFill';
      statVal.dataset.partId = part.id;
      statVal.style.cssText = 'font-weight:600;color:var(--accent);font-variant-numeric:tabular-nums';
      statVal.textContent = formatLiveContainerFillText(part, liveCntAcc);
      statRow.appendChild(statLbl);
      statRow.appendChild(statVal);
      box.appendChild(statRow);

      addPropInput(t('acc_lbl_cap_pcs'), 'number', cap, { min: 1, max: 9999, step: 1 }, (v) => {
        const nextCap = Math.max(1, Math.min(9999, Math.round(Number(v) || cap)));
        store.updatePart(part.id, { capacity: nextCap }, true);
      });

      const opsOnFloor = (store.factory.parts || []).filter(p =>
        isOperatorPart(p) && (p.levelId || 'lv-1') === (part.levelId || 'lv-1')
      );
      if (opsOnFloor.length) {
        const row = document.createElement('div');
        row.className = 'acc-prop-row';
        const lbl = document.createElement('label');
        lbl.textContent = t('acc_lbl_link_op');
        const sel = document.createElement('select');
        const optNone = document.createElement('option');
        optNone.value = '';
        optNone.textContent = t('acc_auto_nearest');
        sel.appendChild(optNone);
        for (const opP of opsOnFloor) {
          const opt = document.createElement('option');
          opt.value = opP.id;
          opt.textContent = `${opP.name} (${opP.stationCode || opP.opRole || 'OP'})`;
          sel.appendChild(opt);
        }
        sel.value = part.linkedOpId || '';
        sel.addEventListener('change', () => {
          const nextOpId = sel.value || null;
          store.updatePart(part.id, { linkedOpId: nextOpId }, true);
        });
        row.appendChild(lbl);
        row.appendChild(sel);
        box.appendChild(row);
      }
    }
    if (part.assetId === 'STR_MAT_SHELF_01' || part.moduleId === 'material_shelf_rack') {
      const cfgCard = document.createElement('div');
      cfgCard.className = 'acc-rack-cfg';
      const mkSegRow = (title, opts, curVal, onPick) => {
        const r = document.createElement('div');
        r.className = 'acc-prop-row';
        const lbl = document.createElement('label');
        lbl.textContent = title;
        const seg = document.createElement('div');
        seg.className = 'acc-seg-mini';
        for (const [val, text, attr] of opts) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `acc-seg-btn${curVal === val ? ' on' : ''}`;
          if (attr) b.dataset[attr] = String(val);
          b.textContent = text;
          b.addEventListener('click', () => onPick(val));
          seg.appendChild(b);
        }
        r.appendChild(lbl);
        r.appendChild(seg);
        cfgCard.appendChild(r);
      };
      const curTiers = Number(part.shelfTiers) === 1 ? 1 : 2;
      const curTilt = part.shelfTilt === 'flat' ? 'flat' : 'slanted';
      const curFaces = Number(part.shelfFaces) === 1 ? 1 : 2;
      mkSegRow(t('acc_rack_tiers'), [[1, t('acc_rack_1t'), 'rackTier'], [2, t('acc_rack_2t'), 'rackTier']], curTiers, (v) => {
        store.updatePart(part.id, { shelfTiers: v, h: v >= 2 ? 1480 : 1220 }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      mkSegRow(t('acc_rack_tilt'), [['slanted', t('acc_rack_slanted'), 'rackTilt'], ['flat', t('acc_rack_flat'), 'rackTilt']], curTilt, (v) => {
        store.updatePart(part.id, { shelfTilt: v }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      mkSegRow(t('acc_rack_faces'), [[1, t('acc_rack_1f'), 'rackFace'], [2, t('acc_rack_2f'), 'rackFace']], curFaces, (v) => {
        store.updatePart(part.id, { shelfFaces: v }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      box.appendChild(cfgCard);
      addPropInput(t('acc_len_m'), 'number', ((part.l || 2400) * 0.001).toFixed(2), { min: 0.6, max: 12, step: 0.2 }, (v) => {
        const nextL = Math.max(600, Math.min(12000, Math.round((Number(v) || 2.4) * 1000)));
        store.updatePart(part.id, { l: nextL }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      addPropInput(t('acc_wid_m'), 'number', ((part.w || 600) * 0.001).toFixed(2), { min: 0.3, max: 1.4, step: 0.05 }, (v) => {
        const nextW = Math.max(300, Math.min(1400, Math.round((Number(v) || 0.6) * 1000)));
        store.updatePart(part.id, { w: nextW }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
    }
    if (isTrashChutePart(part)) {
      const levelsArr = store.factory.levels || [];
      const curStyle = part.chuteStyle || 'inclined_tube';
      const curDiam = Number(part.chuteDiameterMm) || (curStyle === 'outdoor_canopy' ? 700 : curStyle === 'outdoor_box' ? 650 : 600);
      const hasCustomPath = Array.isArray(part.chutePath) && part.chutePath.length >= 2;
      const buildSmoothDefPath = () => {
        const rawDef = buildDefaultChutePathMm(part, levelsArr);
        if (rawDef.length >= 2) {
          return interpolateChutePathZ(rawDef, Number(rawDef[0].dz) || 4350, Number(rawDef[rawDef.length - 1].dz) || 1020);
        }
        return rawDef;
      };
      const evalPath = hasCustomPath ? part.chutePath : buildSmoothDefPath();
      const analysis = analyzeChutePath(evalPath, {
        style: curStyle,
        diameterMm: curDiam,
        autoSupports: part.autoSupports !== false
      });

      const cfgCard = document.createElement('div');
      cfgCard.className = 'chute-acc-card';

      // 1. Kiểu vỏ ống trượt (O1–O4 ngoài trời + C1–C7 trong nhà)
      const styleRow = document.createElement('div');
      styleRow.className = 'acc-prop-row';
      const styleLbl = document.createElement('label');
      styleLbl.textContent = t('prop_arch_style');
      const styleSel = document.createElement('select');
      const styleOpts = [
        ['outdoor_round', t('style_chute_out_round')],
        ['outdoor_box', t('style_chute_out_box')],
        ['outdoor_canopy', t('style_chute_out_canopy')],
        ['outdoor_facade', t('style_chute_out_facade')],
        ['inclined_tube', t('style_chute_inclined')],
        ['vertical_duct', t('style_chute_vertical')],
        ['open_u_trough', t('style_chute_u_trough')],
        ['spiral_chute', t('style_chute_spiral')],
        ['modular_hdpe', t('style_chute_hdpe')],
        ['dual_sorted', t('style_chute_dual')],
        ['exterior_wall', t('style_chute_exterior')]
      ];
      styleSel.innerHTML = styleOpts.map(([v, lbl]) => `<option value="${_escRes(v)}">${_escRes(lbl)}</option>`).join('');
      styleSel.value = curStyle;
      styleSel.addEventListener('change', () => {
        const nextStyle = styleSel.value;
        const patch = { chuteStyle: nextStyle };
        if (isOutdoorChuteStyle(nextStyle)) patch.cutsUpperSlab = false;
        store.updatePart(part.id, patch, true);
        const fresh = store.factory.parts.find(x => x.id === part.id) || part;
        updateSelToolbar();
        renderAccPanel(fresh);
      });
      styleRow.appendChild(styleLbl);
      styleRow.appendChild(styleSel);
      cfgCard.appendChild(styleRow);

      // 2. Độ rộng / tiết diện ống trượt linh hoạt (350–1200 mm cho cả C1–C7 & O1–O4)
      const diamRow = document.createElement('div');
      diamRow.className = 'acc-prop-row';
      const diamLbl = document.createElement('label');
      diamLbl.textContent = t('chute_lbl_width_mm');
      const diamWrap = document.createElement('div');
      diamWrap.className = 'chute-width-ctrl';
      const diamRng = document.createElement('input');
      diamRng.type = 'range';
      diamRng.min = '350';
      diamRng.max = '1200';
      diamRng.step = '50';
      diamRng.value = String(Math.max(350, Math.min(1200, Math.round(curDiam))));
      const diamNum = document.createElement('input');
      diamNum.type = 'number';
      diamNum.min = '350';
      diamNum.max = '1200';
      diamNum.step = '50';
      diamNum.value = diamRng.value;
      const unitTag = document.createElement('span');
      unitTag.textContent = 'mm';
      const applyChuteWidthMm = (rawVal, saveUndo = true) => {
        const clamped = Math.max(350, Math.min(1200, Math.round(Number(rawVal) || 600)));
        diamRng.value = String(clamped);
        diamNum.value = String(clamped);
        store.updatePart(part.id, { chuteDiameterMm: clamped }, saveUndo);
        simEngine.reevaluateChuteDrops?.(part.id);
        updateSelToolbar();
      };
      diamRng.addEventListener('input', () => applyChuteWidthMm(diamRng.value, false));
      diamRng.addEventListener('change', () => {
        applyChuteWidthMm(diamRng.value, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      diamNum.addEventListener('change', () => {
        applyChuteWidthMm(diamNum.value, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      diamWrap.append(diamRng, diamNum, unitTag);
      diamRow.append(diamLbl, diamWrap);
      cfgCard.appendChild(diamRow);

      // 2a. Cỡ rác độc lập (150–1000 mm) + Loại rác (Hỗn hợp / Túi mềm / Thùng cứng) + Chỉ báo kẹt ống
      const curTrashMm = Math.max(150, Math.min(1000, Math.round(Number(part.chuteTrashDiamMm) || 350)));
      const curTrashType = ['bag', 'carton', 'mixed'].includes(part.chuteTrashType) ? part.chuteTrashType : 'mixed';
      const trashRow = document.createElement('div');
      trashRow.className = 'acc-prop-row';
      const trashLbl = document.createElement('label');
      trashLbl.textContent = t('chute_lbl_trash_mm');
      const trashWrap = document.createElement('div');
      trashWrap.className = 'chute-width-ctrl';
      const trashRng = document.createElement('input');
      trashRng.type = 'range';
      trashRng.min = '150';
      trashRng.max = '1000';
      trashRng.step = '25';
      trashRng.value = String(curTrashMm);
      const trashNum = document.createElement('input');
      trashNum.type = 'number';
      trashNum.min = '150';
      trashNum.max = '1000';
      trashNum.step = '25';
      trashNum.value = String(curTrashMm);
      const trashUnit = document.createElement('span');
      trashUnit.textContent = 'mm';
      const jamPill = document.createElement('span');
      const refreshJamPill = (livePart) => {
        const risk = evaluateChuteJamRisk(livePart, levelsArr);
        const stKey = risk.status === 'jam' ? 'chute_status_jam' : (risk.status === 'tight' ? 'chute_status_tight' : 'chute_status_ok');
        jamPill.className = `chute-jam-pill ${risk.status}`;
        jamPill.textContent = `${risk.fillPct}% · ${t(stKey)}`;
      };
      const applyTrashDiamMm = (rawVal, saveUndo = true) => {
        const clamped = Math.max(150, Math.min(1000, Math.round(Number(rawVal) || 350)));
        trashRng.value = String(clamped);
        trashNum.value = String(clamped);
        store.updatePart(part.id, { chuteTrashDiamMm: clamped }, saveUndo);
        const fresh = store.factory.parts.find(x => x.id === part.id) || { ...part, chuteTrashDiamMm: clamped };
        refreshJamPill(fresh);
      };
      trashRng.addEventListener('input', () => applyTrashDiamMm(trashRng.value, false));
      trashRng.addEventListener('change', () => {
        applyTrashDiamMm(trashRng.value, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      trashNum.addEventListener('change', () => {
        applyTrashDiamMm(trashNum.value, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      trashWrap.append(trashRng, trashNum, trashUnit);
      trashRow.append(trashLbl, trashWrap);
      cfgCard.appendChild(trashRow);

      const typeRow = document.createElement('div');
      typeRow.className = 'chute-type-row';
      const typeChips = document.createElement('div');
      typeChips.className = 'chute-type-chips';
      for (const [tv, tKey] of [['mixed', 'chute_trash_mixed'], ['bag', 'chute_trash_bag'], ['carton', 'chute_trash_carton']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `op-mini-btn${curTrashType === tv ? ' on' : ''}`;
        b.textContent = t(tKey);
        b.addEventListener('click', () => {
          store.updatePart(part.id, { chuteTrashType: tv }, true);
          renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
        });
        typeChips.appendChild(b);
      }
      refreshJamPill(part);
      typeRow.append(typeChips, jamPill);
      cfgCard.appendChild(typeRow);

      // 2b. Mô phỏng thả rác (Thả thử ngay + Thông tắc + Xuyên vỏ + Tự thả rác)
      const simDropRow = document.createElement('div');
      simDropRow.className = 'chute-btn-row';
      const btnTestDrop = document.createElement('button');
      btnTestDrop.type = 'button';
      btnTestDrop.className = 'op-mini-btn primary';
      btnTestDrop.textContent = `▶ ${t('chute_sim_drop')}`;
      btnTestDrop.addEventListener('click', () => {
        simEngine.triggerChuteTestDrop?.(part.id);
        setTimeout(() => updateSelToolbar(), 160);
      });
      const btnUnjamAcc = document.createElement('button');
      btnUnjamAcc.type = 'button';
      btnUnjamAcc.className = 'op-mini-btn';
      btnUnjamAcc.textContent = `↺ ${t('chute_btn_unjam')}`;
      btnUnjamAcc.addEventListener('click', () => {
        simEngine.clearChuteDrops?.(part.id);
        updateSelToolbar();
      });
      const autoDropOn = part.chuteAutoDrop !== false;
      const btnAutoDrop = document.createElement('button');
      btnAutoDrop.type = 'button';
      btnAutoDrop.className = `op-mini-btn${autoDropOn ? ' on' : ''}`;
      btnAutoDrop.textContent = `${t('chute_sim_auto')}: ${autoDropOn ? 'ON' : 'OFF'}`;
      btnAutoDrop.addEventListener('click', () => {
        store.updatePart(part.id, { chuteAutoDrop: !autoDropOn }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      const xrayOn = Boolean(part.chuteXray);
      const btnXrayAcc = document.createElement('button');
      btnXrayAcc.type = 'button';
      btnXrayAcc.className = `op-mini-btn${xrayOn ? ' on' : ''}`;
      btnXrayAcc.textContent = `👁 ${t('chute_sim_xray')}: ${xrayOn ? 'ON' : 'OFF'}`;
      btnXrayAcc.addEventListener('click', () => {
        store.updatePart(part.id, { chuteXray: !xrayOn }, true);
        updateSelToolbar();
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      });
      simDropRow.append(btnTestDrop, btnUnjamAcc, btnXrayAcc, btnAutoDrop);
      cfgCard.appendChild(simDropRow);

      // 3. Công tắc Trụ đỡ thép + Thùng đón có mái che
      const togRow = document.createElement('div');
      togRow.className = 'chute-btn-row';
      const suppOn = part.autoSupports !== false;
      const binOn = part.hasCatchBin !== false;
      const mkTog = (label, on, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `op-mini-btn${on ? ' on' : ''}`;
        b.textContent = `${label}: ${on ? 'ON' : 'OFF'}`;
        b.addEventListener('click', onClick);
        return b;
      };
      togRow.appendChild(mkTog(t('chute_lbl_supports'), suppOn, () => {
        store.updatePart(part.id, { autoSupports: !suppOn }, true);
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      }));
      togRow.appendChild(mkTog(t('prop_chute_catch_bin'), binOn, () => {
        store.updatePart(part.id, { hasCatchBin: !binOn }, true);
        updateSelToolbar();
        renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
      }));
      cfgCard.appendChild(togRow);

      // 4. Thanh công cụ vẽ tuyến ống 3D & điều khiển điểm nút
      const actRow = document.createElement('div');
      actRow.className = 'chute-btn-row';
      const btnDraw = document.createElement('button');
      btnDraw.type = 'button';
      btnDraw.className = 'op-mini-btn primary';
      btnDraw.textContent = `✎ ${hasCustomPath ? t('chute_btn_redraw_path') : t('chute_btn_draw_path')}`;
      btnDraw.addEventListener('click', () => startChutePathDraft(part));
      actRow.appendChild(btnDraw);

      if (!hasCustomPath) {
        const btnEditNodes = document.createElement('button');
        btnEditNodes.type = 'button';
        btnEditNodes.className = 'op-mini-btn';
        btnEditNodes.textContent = t('chute_btn_edit_nodes');
        btnEditNodes.addEventListener('click', () => {
          const defPath = buildSmoothDefPath();
          store.updatePart(part.id, { chutePath: defPath }, true);
          renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
        });
        actRow.appendChild(btnEditNodes);
      } else {
        const btnAutoSlope = document.createElement('button');
        btnAutoSlope.type = 'button';
        btnAutoSlope.className = 'op-mini-btn';
        btnAutoSlope.textContent = t('chute_btn_auto_slope');
        btnAutoSlope.addEventListener('click', () => {
          const topZ = Number(part.chutePath[0]?.dz) || 4350;
          const botZ = Number(part.chutePath[part.chutePath.length - 1]?.dz) || 1020;
          const smoothed = interpolateChutePathZ(part.chutePath, topZ, botZ);
          store.updatePart(part.id, { chutePath: smoothed }, true);
          renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
        });
        actRow.appendChild(btnAutoSlope);

        const btnReset = document.createElement('button');
        btnReset.type = 'button';
        btnReset.className = 'op-mini-btn danger';
        btnReset.textContent = t('chute_btn_reset_std');
        btnReset.addEventListener('click', () => {
          store.updatePart(part.id, { chutePath: null }, true);
          updateSelToolbar();
          renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
        });
        actRow.appendChild(btnReset);
      }
      cfgCard.appendChild(actRow);

      // 5. Bảng chỉnh cao độ Z từng điểm nút (chỉ hiện khi có tuyến polyline)
      if (hasCustomPath) {
        const nTitle = document.createElement('div');
        nTitle.className = 'chute-sec-title';
        nTitle.textContent = t('chute_lbl_nodes_title');
        cfgCard.appendChild(nTitle);

        const nList = document.createElement('div');
        nList.className = 'chute-node-list';
        part.chutePath.forEach((pt, idx) => {
          const nr = document.createElement('div');
          nr.className = 'chute-node-row';
          const tag = document.createElement('span');
          tag.className = 'chute-node-tag';
          tag.textContent = `P${idx + 1}`;
          const zInp = document.createElement('input');
          zInp.type = 'number';
          zInp.step = '0.1';
          zInp.min = '0.3';
          zInp.max = '40';
          zInp.value = ((Number(pt.dz) || 0) * 0.001).toFixed(2);
          zInp.addEventListener('change', () => {
            const nextDz = Math.max(300, Math.min(40000, Math.round((parseFloat(zInp.value) || 1) * 1000)));
            const nextPath = part.chutePath.map((n, j) => (j === idx ? { ...n, dz: nextDz } : { ...n }));
            store.updatePart(part.id, { chutePath: nextPath }, true);
            renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
          });
          const unit = document.createElement('small');
          unit.textContent = 'm (Z)';
          nr.appendChild(tag);
          nr.appendChild(zInp);
          nr.appendChild(unit);

          if (idx < part.chutePath.length - 1 && part.chutePath.length < 10) {
            const btnIns = document.createElement('button');
            btnIns.type = 'button';
            btnIns.className = 'op-mini-btn';
            btnIns.title = t('chute_btn_add_mid');
            btnIns.textContent = '+';
            btnIns.addEventListener('click', () => {
              const a = part.chutePath[idx];
              const b = part.chutePath[idx + 1];
              const mid = {
                dx: Math.round(((Number(a.dx) || 0) + (Number(b.dx) || 0)) * 0.5),
                dy: Math.round(((Number(a.dy) || 0) + (Number(b.dy) || 0)) * 0.5),
                dz: Math.round(((Number(a.dz) || 0) + (Number(b.dz) || 0)) * 0.5)
              };
              const nextPath = [...part.chutePath];
              nextPath.splice(idx + 1, 0, mid);
              store.updatePart(part.id, { chutePath: nextPath }, true);
              renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
            });
            nr.appendChild(btnIns);
          }
          if (part.chutePath.length > 2) {
            const btnDel = document.createElement('button');
            btnDel.type = 'button';
            btnDel.className = 'op-mini-btn danger';
            btnDel.textContent = '×';
            btnDel.addEventListener('click', () => {
              const nextPath = part.chutePath.filter((_, j) => j !== idx);
              store.updatePart(part.id, { chutePath: nextPath }, true);
              renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
            });
            nr.appendChild(btnDel);
          }
          nList.appendChild(nr);
        });
        cfgCard.appendChild(nList);
      }

      // 6. Bảng Bóc Tách Đặt Hàng Gia Công (Fabrication BOM) + Cảnh báo độ dốc trọng lực
      const bomCard = document.createElement('div');
      bomCard.className = `chute-bom-card status-${analysis.overallStatus}`;
      const statusLabel = analysis.overallStatus === 'bad'
        ? t('chute_slope_bad')
        : (analysis.overallStatus === 'warn' ? t('chute_slope_warn') : t('chute_slope_ok'));
      const segBadgesHtml = analysis.segments.map(sg =>
        `<span class="chute-seg-pill ${sg.status}">#${sg.index + 1}: ${sg.lengthM.toFixed(1)}m · ${Math.round(sg.slopeDeg)}°</span>`
      ).join('');
      bomCard.innerHTML = `
        <div class="chute-bom-head">
          <span>${_escRes(t('chute_lbl_bom_title'))}</span>
          <span class="chute-status-pill ${analysis.overallStatus}">${_escRes(statusLabel)}</span>
        </div>
        <div class="chute-bom-grid">
          <div><small>${_escRes(t('chute_bom_len'))}</small><b>${analysis.totalLengthM.toFixed(2)} m · ${_escRes(analysis.bom.sectionLabel)}</b></div>
          <div><small>${_escRes(t('chute_bom_mods'))}</small><b>${analysis.bom.moduleCount} đoạn (${analysis.bom.flangeCount} bích) · ${analysis.bom.elbowCount} co</b></div>
          <div><small>${_escRes(t('chute_bom_supp'))}</small><b>${analysis.bom.supportCount} trụ (max ${analysis.bom.maxSupportHeightM.toFixed(1)}m)</b></div>
          <div><small>${_escRes(t('chute_bom_mat'))}</small><b>${_escRes(t('chute_bom_mat_val'))}</b></div>
        </div>
        <div class="chute-seg-pills">${segBadgesHtml}</div>
      `;
      cfgCard.appendChild(bomCard);
      box.appendChild(cfgCard);
    }

    if (isTestEquipmentPart(part)) {
      addPropInput(t('acc_lbl_handling_s'), 'number', part.handlingTimeSec || 1.2, { min: 0.2, max: 60, step: 0.1 }, (v) => {
        const sec = Math.max(0.2, Math.min(60, Number(v) || 1.2));
        store.updatePart(part.id, { handlingTimeSec: sec }, true);
      });
      addPropInput(t('acc_lbl_test_s'), 'number', part.testTimeSec || 4.0, { min: 0.4, max: 300, step: 0.2 }, (v) => {
        const sec = Math.max(0.4, Math.min(300, Number(v) || 4.0));
        store.updatePart(part.id, { testTimeSec: sec, manualCycleTime: true }, true);
      });
      addPropInput(t('acc_lbl_eff_pct'), 'number', part.efficiencyPct ?? 100, { min: 10, max: 200, step: 5 }, (v) => {
        const effPct = Math.max(10, Math.min(200, Math.round(Number(v) || 100)));
        store.updatePart(part.id, { efficiencyPct: effPct }, true);
        const ts = simEngine.testStations?.get(part.id);
        if (ts) ts.efficiencyPct = effPct;
        updateSelToolbar();
      });
      addPropInput(t('acc_lbl_fail_pct'), 'number', part.failRatePct ?? 0, { min: 0, max: 100, step: 1 }, (v) => {
        const failPct = Math.max(0, Math.min(100, Math.round((Number(v) || 0) * 10) / 10));
        store.updatePart(part.id, { failRatePct: failPct }, true);
        const ts = simEngine.testStations?.get(part.id);
        if (ts) ts.failRatePct = failPct;
        updateSelToolbar();
      });
    }
    return;
  }

  const fullBeltAcc = supportsFullBeltAccessories(part);
  accPanel.classList.toggle('acc-compact-conv', fullBeltAcc);
  if (quickEl) quickEl.classList.toggle('hidden', !fullBeltAcc);
  if (saveBtn) saveBtn.classList.toggle('hidden', !fullBeltAcc);

  if (titleEl) titleEl.textContent = fullBeltAcc ? t('acc_conv_title') : (getLocalizedAssetName(part, false) || part.name || t('accessories'));
  if (subEl) {
    subEl.textContent = '';
    subEl.classList.add('hidden');
  }

  const acc = normalizeAccessories(part.accessories, isReturn);
  const commitAcc = (nextAcc) => {
    const workers = fullBeltAcc ? estimateOperators(nextAcc, part.l) : (part.workers || 0);
    store.updatePart(part.id, { accessories: nextAcc, workers }, true);
    if (workspaceMode === 'sim') {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics(), true);
    }
    renderAccPanel(store.factory.parts.find(x => x.id === part.id) || part);
  };

  if (isStraightConveyorPart(part)) {
    const curDeck = part.deckPos || (part.upperDeck ? 'upper' : 'floor');
    const upperSpan = computeUpperChainSpan(part, store.factory.parts || []);
    const deckBar = document.createElement('div');
    deckBar.className = 'acc-deck-bar';

    if (!isReturn) {
      const seg = document.createElement('div');
      seg.className = 'acc-seg-mini acc-deck-seg';
      const deckOpts = [
        ['floor', t('acc_deck_floor')],
        ['upper', t('acc_deck_upper')],
        ['lower', t('acc_deck_lower')]
      ];
      for (const [mode, label] of deckOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.deckMode = mode;
        b.className = `acc-seg-btn${curDeck === mode ? ' on' : ''}`;
        b.textContent = label;
        b.addEventListener('click', () => {
          if (curDeck === mode) return;
          const fresh = setConveyorDeckPos(part, mode);
          if (fresh) renderAccPanel(fresh);
        });
        seg.appendChild(b);
      }
      deckBar.appendChild(seg);

      if (curDeck === 'floor') {
        const bSpawn = document.createElement('button');
        bSpawn.type = 'button';
        bSpawn.className = 'acc-mini-act';
        bSpawn.dataset.accSpawnAux = '1';
        bSpawn.textContent = t('acc_add_aux');
        bSpawn.addEventListener('click', () => {
          const res = spawnOrToggleUpperDeckConveyor(part);
          if (res) renderAccPanel(res);
        });
        deckBar.appendChild(bSpawn);
      }
    }

    if (upperSpan) {
      const bMatch = document.createElement('button');
      bMatch.type = 'button';
      bMatch.className = 'acc-mini-act';
      bMatch.title = t('sel_btn_match_chain_tip');
      bMatch.textContent = `📏 ${fmtM(upperSpan.l)}m`;
      bMatch.addEventListener('click', () => {
        matchSelectedConveyorToUpperChain(part);
        const fresh = store.factory.parts.find(x => x.id === part.id);
        if (fresh) renderAccPanel(fresh);
      });
      deckBar.appendChild(bMatch);
    }

    if (deckBar.children.length) box.appendChild(deckBar);
  }

  const isPthChainConv = part.assetId === 'CNV_PTH_CHAIN_01' || part.moduleId === 'pth_chain_conveyor';
  const toggleRows = (fullBeltAcc
    ? ACCESSORY_ROWS.filter(r => r.toggle && (!r.pthOnly || isPthChainConv))
    : ACCESSORY_ROWS.filter(r => r.key === 'endSensor' || (r.pthOnly && isPthChainConv)));

  if (toggleRows.length) {
    const chipBar = document.createElement('div');
    chipBar.className = `acc-chip-bar${toggleRows.length === 3 ? ' cols-3' : ''}`;
    for (const row of toggleRows) {
      const isOn = Boolean(acc[row.key]?.[row.toggle]);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.dataset.accToggle = row.key;
      chip.className = `acc-toggle-chip${isOn ? ' on' : ''}`;
      chip.innerHTML = `<span class="acc-chip-dot"></span><span>${_escRes(getLocalizedAccRow(row.key, false, row.label))}</span>`;
      chip.addEventListener('click', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        nextAcc[row.key][row.toggle] = !nextAcc[row.key][row.toggle];
        commitAcc(nextAcc);
      });
      chipBar.appendChild(chip);
    }
    box.appendChild(chipBar);
  }

  const slopeAcc = getConveyorSlopeMetrics(part);
  const canSlopeAcc = supportsSlopedConveyorPart(part);

  if (fullBeltAcc) {
    const sideGrid = document.createElement('div');
    sideGrid.className = 'acc-compact-grid';
    const sideRows = ACCESSORY_ROWS.filter(r => r.sides);
    for (const row of sideRows) {
      const state = acc[row.key] || {};
      const blockedBySlope = slopeAcc.isSloped && (row.key === 'shelf' || row.key === 'trough');
      const isAny = !blockedBySlope && Boolean(state.left || state.right);
      const cell = document.createElement('div');
      cell.className = `acc-compact-cell${isAny ? ' on' : ''}${blockedBySlope ? ' disabled-slope' : ''}`;

      const lbl = document.createElement('span');
      lbl.className = 'acc-cell-lbl';
      lbl.textContent = getLocalizedAccRow(row.key, true, row.label);
      lbl.title = getLocalizedAccRow(row.key, false, row.label);
      cell.appendChild(lbl);

      if (row.num) {
        const nw = document.createElement('div');
        nw.className = 'acc-inline-num';
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.className = 'acc-num sm';
        inp.min = String(row.num.min);
        inp.max = String(row.num.max);
        inp.step = '1';
        inp.value = String(Math.round((state[row.num.field] || 0) / row.num.scale));
        inp.disabled = blockedBySlope;
        inp.title = `${t('width')} (${row.num.min}–${row.num.max} ${row.num.unit})`;
        inp.addEventListener('change', () => {
          const v = Math.max(row.num.min, Math.min(row.num.max, Math.round(Number(inp.value) || 0)));
          const nextAcc = normalizeAccessories(part.accessories, isReturn);
          nextAcc[row.key][row.num.field] = v * row.num.scale;
          commitAcc(nextAcc);
        });
        nw.appendChild(inp);
        const u = document.createElement('span');
        u.textContent = row.num.unit;
        nw.appendChild(u);
        cell.appendChild(nw);
      }

      const sides = document.createElement('div');
      sides.className = 'acc-sides';
      for (const [sideKey, sideLabel] of [['left', t('acc_left')], ['right', t('acc_right')]]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `acc-side-btn sm${state[sideKey] ? ' on' : ''}`;
        b.disabled = blockedBySlope;
        b.textContent = sideLabel;
        b.addEventListener('click', () => {
          const nextAcc = normalizeAccessories(part.accessories, isReturn);
          nextAcc[row.key][sideKey] = !nextAcc[row.key][sideKey];
          commitAcc(nextAcc);
        });
        sides.appendChild(b);
      }
      cell.appendChild(sides);
      sideGrid.appendChild(cell);
    }
    box.appendChild(sideGrid);

    const mountedGrid = document.createElement('div');
    mountedGrid.className = 'acc-compact-grid acc-mounted-grid';
    const mountedAll = normalizeMountedItems(acc.mountedItems, acc);
    const defaultSide = acc.shelf?.left && !acc.shelf?.right ? 'left' : 'right';

    for (const mType of MOUNTED_ACC_TYPES) {
      const mLoc = getLocalizedMountedAcc(mType.id, mType);
      const itemsOfKind = mountedAll.filter(m => m.kind === mType.id);
      const count = itemsOfKind.length;
      const cell = document.createElement('div');
      cell.className = `acc-compact-cell acc-mounted-cell${count > 0 ? ' on' : ''}`;
      cell.dataset.mountedKind = mType.id;

      const btnTog = document.createElement('button');
      btnTog.type = 'button';
      btnTog.dataset.mountedToggle = mType.id;
      btnTog.className = `acc-mounted-toggle${count > 0 ? ' on' : ''}`;
      btnTog.title = mLoc.desc;
      btnTog.innerHTML = `<span class="acc-chip-dot" style="${count > 0 ? '' : `background:${mType.color}66`}"></span><span>${_escRes(mLoc.shortName)}</span>`;
      btnTog.addEventListener('click', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        setMountedItemCount(nextAcc, mType.id, count > 0 ? 0 : 1, defaultSide);
        commitAcc(nextAcc);
      });
      cell.appendChild(btnTog);

      const stepWrap = document.createElement('div');
      stepWrap.className = 'acc-jig-qty';
      const bSub = document.createElement('button');
      bSub.type = 'button';
      bSub.className = 'acc-qty-step';
      bSub.dataset.mountedStep = `${mType.id}:-1`;
      bSub.textContent = '−';
      const inpN = document.createElement('input');
      inpN.type = 'number';
      inpN.className = 'acc-num sm';
      inpN.dataset.mountedCount = mType.id;
      inpN.min = '0';
      inpN.max = String(mType.maxCount || 20);
      inpN.step = '1';
      inpN.value = String(count);
      inpN.title = mLoc.name;
      const bAdd = document.createElement('button');
      bAdd.type = 'button';
      bAdd.className = 'acc-qty-step';
      bAdd.dataset.mountedStep = `${mType.id}:+1`;
      bAdd.textContent = '+';

      const applyCount = (val) => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        setMountedItemCount(nextAcc, mType.id, val, defaultSide);
        commitAcc(nextAcc);
      };
      bSub.addEventListener('click', () => applyCount(count - 1));
      bAdd.addEventListener('click', () => applyCount(count + 1));
      inpN.addEventListener('change', () => applyCount(Number(inpN.value)));

      stepWrap.appendChild(bSub);
      stepWrap.appendChild(inpN);
      stepWrap.appendChild(bAdd);
      cell.appendChild(stepWrap);
      mountedGrid.appendChild(cell);
    }

    const specCell = document.createElement('div');
    specCell.className = 'acc-compact-cell acc-spec-cell';
    const zBaseM = (part.z || 0) * 0.001;
    const hSpecTxt = slopeAcc.isSloped
      ? `H ${(zBaseM + slopeAcc.h1M).toFixed(2)}→${(zBaseM + slopeAcc.h2M).toFixed(2)}m (${slopeAcc.slopeDeg >= 0 ? '+' : ''}${Math.round(slopeAcc.slopeDeg)}°)`
      : `H ${(zBaseM + (part.h || 800) * 0.001).toFixed(2)}m`;
    specCell.innerHTML = `<span class="acc-spec-txt">${fmtM(part.l)}×${fmtM(part.w)}m · ${hSpecTxt}</span><span class="acc-spec-op">${_escRes(t('acc_drag_3d'))}</span>`;
    mountedGrid.appendChild(specCell);

    box.appendChild(mountedGrid);
  }

  // Hàng chỉnh chiều cao chân băng tải linh hoạt (200–1800 mm), hỗ trợ nghiêng 2 đầu (H1 → H2) + nút đồng bộ H cả chuyền
  const isSlimAuxAcc = part.deckPos === 'upper' || part.deckPos === 'lower' || Boolean(part.upperDeck);
  if (!isSlimAuxAcc) {
    const hBar = document.createElement('div');
    hBar.className = 'acc-height-bar';
    const curHMm = Math.round(Number(part.h) || 800);
    const hLbl = document.createElement('span');
    hLbl.className = 'acc-h-lbl';
    hLbl.textContent = slopeAcc.isSloped ? t('conv_h_in') : t('conv_height_short');
    const hInp = document.createElement('input');
    hInp.id = 'inpAccConvHeightM';
    hInp.type = 'number';
    hInp.className = 'acc-h-inp';
    hInp.min = '0.20';
    hInp.max = '1.8';
    hInp.step = '0.05';
    hInp.value = (curHMm / 1000).toFixed(2).replace(/\.?0+$/, '');
    hInp.addEventListener('change', () => {
      const raw = parseFloat(String(hInp.value).replace(',', '.'));
      if (!raw || raw <= 0) return;
      const nextMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
      if (slopeAcc.isSloped) {
        setConveyorSlopeHeightsMm(part, nextMm, slopeAcc.hEndMm);
      } else {
        setConveyorHeightMm(part, nextMm);
      }
    });
    hBar.appendChild(hLbl);
    hBar.appendChild(hInp);
    if (!slopeAcc.isSloped) {
      for (const presetMm of [300, 720, 800, 900, 1100]) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `acc-h-chip${Math.abs(curHMm - presetMm) <= 10 ? ' active' : ''}`;
        chip.textContent = (presetMm / 1000).toFixed(2);
        chip.addEventListener('click', () => setConveyorHeightMm(part, presetMm));
        hBar.appendChild(chip);
      }
    }
    if (canSlopeAcc) {
      const btnSlopeAcc = document.createElement('button');
      btnSlopeAcc.type = 'button';
      btnSlopeAcc.id = 'btnAccToggleConvSlope';
      btnSlopeAcc.className = `acc-h-slope-btn${slopeAcc.isSloped ? ' active' : ''}`;
      btnSlopeAcc.title = t('conv_slope_toggle_tip');
      btnSlopeAcc.textContent = `∠ ${t('conv_slope_toggle')}`;
      btnSlopeAcc.addEventListener('click', () => toggleConveyorSlope(part));
      hBar.appendChild(btnSlopeAcc);
    }
    const btnSyncH = document.createElement('button');
    btnSyncH.type = 'button';
    btnSyncH.id = 'btnAccSyncChainH';
    btnSyncH.className = 'acc-h-sync';
    btnSyncH.title = t('conv_sync_chain_h_tip');
    btnSyncH.textContent = `↕ ${t('conv_sync_chain_h')}`;
    btnSyncH.addEventListener('click', () => syncConnectedConveyorChainHeight(part));
    hBar.appendChild(btnSyncH);

    if (canSlopeAcc && slopeAcc.isSloped) {
      const sRow = document.createElement('div');
      sRow.className = 'acc-slope-row';
      const h2Lbl = document.createElement('span');
      h2Lbl.className = 'acc-h-lbl';
      h2Lbl.textContent = `→ ${t('conv_h_out')}`;
      const h2Inp = document.createElement('input');
      h2Inp.id = 'inpAccConvHeightEndM';
      h2Inp.type = 'number';
      h2Inp.className = 'acc-h-inp';
      h2Inp.min = '0.20';
      h2Inp.max = '1.8';
      h2Inp.step = '0.05';
      h2Inp.value = (slopeAcc.hEndMm / 1000).toFixed(2).replace(/\.?0+$/, '');
      h2Inp.addEventListener('change', () => {
        const raw = parseFloat(String(h2Inp.value).replace(',', '.'));
        if (!raw || raw <= 0) return;
        const nextMm = raw >= 150 ? Math.round(raw) : Math.round(raw * 1000);
        setConveyorSlopeHeightsMm(part, curHMm, nextMm);
      });
      const btnSwapAcc = document.createElement('button');
      btnSwapAcc.type = 'button';
      btnSwapAcc.id = 'btnAccSwapConvSlope';
      btnSwapAcc.className = 'acc-h-chip';
      btnSwapAcc.title = t('conv_slope_swap_tip');
      btnSwapAcc.textContent = `⇄ ${t('conv_slope_swap')}`;
      btnSwapAcc.addEventListener('click', () => swapConveyorSlope(part));
      const degSpan = document.createElement('span');
      degSpan.className = 'acc-h-deg';
      degSpan.textContent = `${slopeAcc.slopeDeg >= 0 ? '+' : ''}${Math.round(slopeAcc.slopeDeg)}°`;
      sRow.appendChild(h2Lbl);
      sRow.appendChild(h2Inp);
      sRow.appendChild(btnSwapAcc);
      sRow.appendChild(degSpan);
      hBar.appendChild(sRow);
    }
    box.appendChild(hBar);
  }

  const jl = acc.jigLoop || { enabled: false, jigType: 'JIG_ASM_TRAY_01', count: 8 };
  const jigInline = document.createElement('div');
  jigInline.className = `acc-jig-inline${jl.enabled ? ' on' : ''}`;

  const btnJigOn = document.createElement('button');
  btnJigOn.type = 'button';
  btnJigOn.id = 'btnAccJigLoopToggle';
  btnJigOn.className = `acc-toggle-chip sm${jl.enabled ? ' on' : ''}`;
  btnJigOn.innerHTML = `<span class="acc-chip-dot"></span><span>Jig</span>`;
  btnJigOn.addEventListener('click', () => {
    const nextAcc = normalizeAccessories(part.accessories, isReturn);
    nextAcc.jigLoop.enabled = !nextAcc.jigLoop.enabled;
    commitAcc(nextAcc);
  });

  const typeSel = document.createElement('select');
  typeSel.id = 'selAccJigType';
  typeSel.className = 'acc-jig-select';
  for (const jt of LINE_JIG_TYPES) {
    const jLoc = getLocalizedJigType(jt.id, jt);
    const opt = document.createElement('option');
    opt.value = jt.id;
    opt.textContent = `${jLoc.name} (${Math.round(jt.dimsM[0] * 100)}×${Math.round(jt.dimsM[2] * 100)}cm)`;
    if (jt.id === jl.jigType) opt.selected = true;
    typeSel.appendChild(opt);
  }
  typeSel.addEventListener('change', () => {
    const nextAcc = normalizeAccessories(part.accessories, isReturn);
    nextAcc.jigLoop.jigType = typeSel.value;
    nextAcc.jigLoop.enabled = true;
    commitAcc(nextAcc);
  });

  const qtyWrap = document.createElement('div');
  qtyWrap.className = 'acc-jig-qty';
  const btnMinus = document.createElement('button');
  btnMinus.type = 'button';
  btnMinus.className = 'acc-qty-step';
  btnMinus.textContent = '−';
  const qtyInp = document.createElement('input');
  qtyInp.id = 'inpAccJigCount';
  qtyInp.type = 'number';
  qtyInp.className = 'acc-num sm';
  qtyInp.min = '1';
  qtyInp.max = '60';
  qtyInp.step = '1';
  qtyInp.value = String(Math.max(1, Math.min(60, Math.round(Number(jl.count) || 8))));
  const btnPlus = document.createElement('button');
  btnPlus.type = 'button';
  btnPlus.className = 'acc-qty-step';
  btnPlus.textContent = '+';

  const setQty = (raw) => {
    const nextN = Math.max(1, Math.min(60, Math.round(Number(raw) || 1)));
    const nextAcc = normalizeAccessories(part.accessories, isReturn);
    nextAcc.jigLoop.count = nextN;
    nextAcc.jigLoop.enabled = true;
    commitAcc(nextAcc);
  };
  btnMinus.addEventListener('click', () => setQty(Number(qtyInp.value) - 1));
  btnPlus.addEventListener('click', () => setQty(Number(qtyInp.value) + 1));
  qtyInp.addEventListener('change', () => setQty(qtyInp.value));

  qtyWrap.appendChild(btnMinus);
  qtyWrap.appendChild(qtyInp);
  qtyWrap.appendChild(btnPlus);

  jigInline.appendChild(btnJigOn);
  jigInline.appendChild(typeSel);
  jigInline.appendChild(qtyWrap);
  box.appendChild(jigInline);

  const railList = acc.railDevices || [];
  const railWrap = document.createElement('div');
  railWrap.className = `acc-rail-inline${railList.length ? ' on' : ''}`;

  const railAddRow = document.createElement('div');
  railAddRow.className = 'acc-rail-add-bar';
  const railLbl = document.createElement('span');
  railLbl.className = 'acc-cell-lbl';
  railLbl.textContent = t('acc_rail_lbl');
  railLbl.title = t('acc_rail_tip');
  railAddRow.appendChild(railLbl);

  for (const rType of RAIL_DEVICE_TYPES) {
    const rLoc = getLocalizedRailDevice(rType.id, rType);
    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.className = 'acc-rail-add-btn';
    btnAdd.dataset.addRailKind = rType.id;
    btnAdd.title = rLoc.desc;
    btnAdd.innerHTML = `<i style="background:${rType.color}"></i>+${_escRes(rLoc.shortName)}`;
    btnAdd.addEventListener('click', () => {
      const nextAcc = normalizeAccessories(part.accessories, isReturn);
      const existing = nextAcc.railDevices || [];
      const defaultFrac = Math.min(0.90, 0.22 + (existing.length % 5) * 0.16);
      existing.push({
        id: `rd-${Date.now().toString(36).slice(-4)}${existing.length + 1}`,
        kind: rType.id,
        posFrac: Math.round(defaultFrac * 100) / 100,
        side: 'right',
        scope: 'jig'
      });
      nextAcc.railDevices = existing;
      commitAcc(nextAcc);
    });
    railAddRow.appendChild(btnAdd);
  }
  railWrap.appendChild(railAddRow);

  if (railList.length) {
    const devWrap = document.createElement('div');
    devWrap.className = 'acc-rail-list';
    railList.forEach((dev, idx) => {
      const meta = RAIL_DEVICE_BY_ID[dev.kind] || RAIL_DEVICE_TYPES[0];
      const rLoc = getLocalizedRailDevice(meta.id, meta);
      const itemEl = document.createElement('div');
      itemEl.className = 'acc-rail-item compact';

      const posM = ((dev.posFrac * (part.l || 1000)) * 0.001).toFixed(2);
      const tag = document.createElement('span');
      tag.className = 'acc-rail-tag';
      tag.innerHTML = `<i style="background:${meta.color}"></i>${_escRes(rLoc.shortName)}#${idx + 1}`;
      const posSm = document.createElement('small');
      posSm.textContent = `${posM}m`;

      const rng = document.createElement('input');
      rng.type = 'range';
      rng.className = 'acc-rail-slider';
      rng.min = '5';
      rng.max = '95';
      rng.step = '1';
      rng.value = String(Math.round(dev.posFrac * 100));
      rng.addEventListener('input', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        const cur = (nextAcc.railDevices || []).find(d => d.id === dev.id);
        if (cur) cur.posFrac = Math.round(Number(rng.value)) / 100;
        store.updatePart(part.id, { accessories: nextAcc }, false);
        posSm.textContent = `${(((Number(rng.value) / 100) * (part.l || 1000)) * 0.001).toFixed(2)}m`;
      });
      rng.addEventListener('change', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        const cur = (nextAcc.railDevices || []).find(d => d.id === dev.id);
        if (cur) cur.posFrac = Math.round(Number(rng.value)) / 100;
        commitAcc(nextAcc);
      });

      const btnScope = document.createElement('button');
      btnScope.type = 'button';
      btnScope.className = `acc-side-btn sm${dev.scope === 'belt' ? ' on' : ''}`;
      btnScope.textContent = dev.scope === 'belt' ? t('acc_scope_belt') : t('acc_scope_jig');
      btnScope.title = dev.scope === 'belt' ? t('acc_scope_belt_tip') : t('acc_scope_jig_tip');
      btnScope.addEventListener('click', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        const cur = (nextAcc.railDevices || []).find(d => d.id === dev.id);
        if (cur) cur.scope = cur.scope === 'belt' ? 'jig' : 'belt';
        commitAcc(nextAcc);
      });

      const btnSide = document.createElement('button');
      btnSide.type = 'button';
      btnSide.className = 'acc-side-btn sm';
      btnSide.textContent = dev.side === 'left' ? t('acc_left_s') : t('acc_right_s');
      btnSide.title = dev.side === 'left' ? t('acc_left') : t('acc_right');
      btnSide.addEventListener('click', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        const cur = (nextAcc.railDevices || []).find(d => d.id === dev.id);
        if (cur) cur.side = cur.side === 'left' ? 'right' : 'left';
        commitAcc(nextAcc);
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'acc-rail-del';
      btnDel.textContent = '×';
      btnDel.addEventListener('click', () => {
        const nextAcc = normalizeAccessories(part.accessories, isReturn);
        nextAcc.railDevices = (nextAcc.railDevices || []).filter(d => d.id !== dev.id);
        commitAcc(nextAcc);
      });

      itemEl.appendChild(tag);
      itemEl.appendChild(rng);
      itemEl.appendChild(posSm);
      itemEl.appendChild(btnScope);
      itemEl.appendChild(btnSide);
      itemEl.appendChild(btnDel);
      devWrap.appendChild(itemEl);
    });
    railWrap.appendChild(devWrap);
  }
  box.appendChild(railWrap);
}

document.getElementById('btnCloseAcc').addEventListener('click', () => {
  hideAccPanel();
});

document.getElementById('accQuickPresets').addEventListener('click', (e) => {
  const preset = e.target.closest('[data-acc-preset]')?.dataset.accPreset;
  if (!preset) return;
  const sel = store.getSelectedParts();
  if (sel.length !== 1) return;
  const p = sel[0];

  const nextAcc = JSON.parse(JSON.stringify(DEFAULT_ACCESSORIES));
  if (preset === 'left1') {
    nextAcc.guide = { left: true, right: true };
    nextAcc.shelf = { left: true, right: false, width: 300 };
    nextAcc.trough = { left: true, right: false, width: 100 };
    nextAcc.lamp.on = true;
    nextAcc.andon.on = true;
    nextAcc.sop.left = true;
    setMountedItemCount(nextAcc, 'ionizer_bar', 1, 'center');
  } else if (preset === 'both2') {
    nextAcc.guide = { left: true, right: true };
    nextAcc.shelf = { left: true, right: true, width: 300 };
    nextAcc.trough = { left: true, right: true, width: 100 };
    nextAcc.lamp.on = true;
    nextAcc.andon.on = true;
    nextAcc.sop = { left: true, right: true };
    setMountedItemCount(nextAcc, 'ionizer_bar', 1, 'center');
  }
  store.updatePart(p.id, { accessories: nextAcc, workers: estimateOperators(nextAcc, p.l) }, true);
  renderAccPanel(store.factory.parts.find(x => x.id === p.id) || p);
});

const btnSaveAccPresetEl = document.getElementById('btnSaveAccPreset');
btnSaveAccPresetEl.addEventListener('click', async () => {
  const sel = store.getSelectedParts();
  if (sel.length !== 1 || !isConfigurableConveyor(sel[0])) return;
  const p0 = sel[0];
  const defaultName = t('prompt_conv_preset_default', { m: fmtM(p0.l) });
  const name = await popups.prompt({
    title: t('prompt_conv_preset_title'),
    defaultValue: defaultName,
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: btnSaveAccPresetEl
  });
  if (!name || !name.trim()) return;
  const p = store.getPart(p0.id) || p0;

  const acc = normalizeAccessories(p.accessories);
  let thumbBase64 = null;
  if (THREE) {
    try {
      const mod = getParametricModuleForPart(p) || BELT_CONVEYOR_1M_MODULE;
      const sample = mod.build3D(THREE, { ...p, accessories: acc });
      thumbBase64 = renderThumbnailDataUrl(THREE, sample, 256);
    } catch (_) {
      thumbBase64 = null;
    }
  }

  const partPayload = {
    name: name.trim(),
    domain: 'factory',
    category: 'Băng tải ghép',
    tags: ['bang tai', 'phu kien', 'custom'],
    moduleId: 'belt_conveyor_1m',
    layer: '3_CONVEYOR',
    color: p.color || '#0d7a5f',
    size: { l: p.l, w: p.w, h: p.h },
    mount: 'floor',
    hasPorts: true,
    accessories: acc,
    workers: p.workers || 0,
    power: p.power || 0.4
  };

  try {
    const resp = await fetch('/api/parts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ part: partPayload, thumbBase64 })
    });
    const ctype = String(resp.headers?.get?.('content-type') || '').toLowerCase();
    if (!resp.ok || !ctype.includes('application/json')) {
      throw new Error('Static server or HTTP error');
    }
    const res = await resp.json();
    if (!res.ok) throw new Error(res.error || 'Server error');
    await loadLibrary(store);
    activeTab = 'all';
    renderTray();
    toast(`Đã lưu mẫu "${res.part.name}" vào Thư viện mẫu (giữ nguyên toàn bộ phụ kiện)`);
  } catch (_) {
    // Web tĩnh / GitHub Pages: lưu bền vững vào IndexedDB kèm fallback customCatalog nếu IDB lỗi
    try {
      const idbRes = await saveCustomPartIdb(partPayload, null, thumbBase64);
      if (idbRes?.ok) {
        await loadLibrary(store);
        activeTab = 'all';
        renderTray();
        toast(`${t('imp_saved_idb')}: "${partPayload.name}"`);
        return;
      }
    } catch (__) {}
    const tpl = {
      tplId: uid('conv-preset'),
      moduleId: 'belt_conveyor_1m',
      domain: 'factory',
      category: 'conveyor',
      shape: 'parametric_module',
      name: partPayload.name,
      codePrefix: 'BCV',
      layer: '3_CONVEYOR',
      color: partPayload.color,
      l: p.l, w: p.w, h: p.h,
      hasInOutPorts: true,
      accessories: acc,
      workers: partPayload.workers,
      power: partPayload.power,
      thumbUrl: thumbBase64
    };
    store.factory.customCatalog = store.factory.customCatalog || [];
    store.factory.customCatalog.push(tpl);
    store.emit('library');
    renderTray();
    toast(`Đã lưu mẫu "${tpl.name}" vào phiên hiện tại`);
  }
});

function onEngineReady() {
  const msg = document.getElementById('engineMsg');
  if (scene3d.mode !== 'three') {
    msg.textContent = scene3d.initError
      ? `Chế độ 3D rút gọn (WebGL lỗi: ${scene3d.initError})`
      : 'Chế độ 3D rút gọn (thiết bị chưa bật WebGL).';
    return;
  }
  msg.classList.add('hidden');

  THREE = scene3d.THREE;
  bakeModuleThumbnails(THREE);
  renderTray();
  groundPlane.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  groundPlane.hit = new THREE.Vector3();
  syncGroundPlaneToActiveLevel();

  matOk = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.5, depthWrite: false });
  matOk.userData = { _sharedCached: true };
  matBad = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.5, depthWrite: false });
  matBad.userData = { _sharedCached: true };

  const c = scene3d.controls;
  c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
  c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  c.screenSpacePanning = false;
  c.zoomToCursor = true;
  c.addEventListener('change', scheduleSelToolbarReposition);

  ready = true;
  scene3d.setFloatingLabelsVisible(showFloatingLabels);
  scene3d.resize();
  scene3d.frameVisibleOrSelected(false, false);
}

let _selToolbarRaf = 0;
let _routingBoardRaf = 0;
function scheduleUpdateSelToolbar() {
  if (_selToolbarRaf) return;
  _selToolbarRaf = requestAnimationFrame(() => {
    _selToolbarRaf = 0;
    updateSelToolbar();
  });
}
function scheduleRenderRoutingBoard() {
  if (_routingBoardRaf || !routingBoardEl || routingBoardEl.classList.contains('hidden')) return;
  _routingBoardRaf = requestAnimationFrame(() => {
    _routingBoardRaf = 0;
    renderRoutingBoard();
  });
}

store.subscribe((topic) => {
  renderStats();
  if (topic !== 'selection') {
    renderLevelsBar();
  }
  if (topic === 'library') {
    renderTray();
  }
  if (topic === 'geometry' || topic === 'change') {
    invalidatePresentationCache();
    if (workspaceMode === 'present') {
      buildPresentationPlaylist();
      updatePresentationCardStatic();
      if (presState.camMode === 'walk') {
        presState.walkColliders = scene3d.getWalkColliders(0.28);
      }
    }
  }
  if (topic === 'geometry') {
    scheduleRenderRoutingBoard();
    refreshSimLineOptions();
    if (workspaceMode === 'sim' || workspaceMode === 'present' || simEngine.simTime > 0) {
      simEngine.rebuildNetwork();
      updateSimBarUI(simEngine.getMetrics(), true);
    }
  }
  if (topic !== 'selection') renderViewChips();
  scheduleUpdateSelToolbar();
});

window.addEventListener('resize', () => {
  _cachedCanvasRect = null;
  scene3d.resize();
  updateSelToolbar();
  updateModeSliderThumb();
  updateStudioSliderThumb();
});

// ==================== VIEWCUBE 3D TỐI GIẢN, NHÃN NỔI & CHẾ ĐỘ TRÌNH CHIẾU ĐA GÓC ====================
let showViewCube = localStorage.getItem('fc_show_viewcube') !== '0';
let showFloatingLabels = localStorage.getItem('fc_show_floating_labels') !== '0';
const viewCubeEl = document.getElementById('viewCubeWidget');

const presState = {
  tracks: [],            // [{ key: 'ALL' | lineKey, code, label }]
  trackIdx: 0,
  camMode: 'free',       // 'free' (Góc tĩnh) | 'tour' (Bay dọc chuyền đa góc) | 'walk' (Đi bộ có va chạm) | 'follow' (Bám theo)
  solo: false,
  autoNext: false,
  showCard: true,
  followPartId: null,
  savedCutaway: null,
  rafId: null,
  lastTs: 0,
  tourElapsed: 0,
  tourShotIdx: -1,
  tourBlendFrom: null,   // { pos, tgt, t }
  autoNextTimer: 0,
  pausedAutoCamUntil: 0,
  userGrabbing: false,
  clickStart: null,
  walkKeys: new Set(),
  walkColliders: null,
  walkBobPhase: 0,
  walkMoveFactor: 0,
  walkIdleClock: 0,
  walkPosM: null,
  walkYaw: 0,
  walkPitch: -0.06,
  walkLookDrag: null,
  designCtSec: 0,
  designTargetUph: 0,
  uphSparkHistory: [],
  lastSparkSampleTs: 0,
  lastSparkTrackKey: '',
  cachedTrackKey: null,
  cachedProfile: null,
  cachedShots: null,
  cachedTotalDur: 0,
  idleTimerId: null,
  chromeIdle: false,
  hoveringChrome: false
};

let cinemaRecorder = null;
let cinemaHudTimerId = null;

function formatRecClock(secFloat) {
  const tot = Math.max(0, Math.floor(Number(secFloat) || 0));
  const m = Math.floor(tot / 60);
  const s = tot % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function syncCinemaRecorderUI(stInfo = null) {
  const info = stInfo || cinemaRecorder?.getState?.() || { state: 'idle', config: { resolution: '1080p', fps: 60 }, elapsedSec: 0 };
  const active = info.state === 'recording' || info.state === 'paused';
  const hud = document.getElementById('cinemaRecHud');
  const btnPresRec = document.getElementById('btnPresRecord');
  const btnRailRec = document.getElementById('btnRailRecord');
  if (btnPresRec) btnPresRec.classList.toggle('is-recording', active);
  if (btnRailRec) btnRailRec.classList.toggle('is-recording', active);
  if (!hud) return;

  hud.classList.toggle('hidden', !active);
  hud.classList.toggle('paused', info.state === 'paused');

  const lblState = document.getElementById('lblRecStateText');
  if (lblState) lblState.textContent = info.state === 'paused' ? t('rec_paused') : t('rec_recording');

  const lblTimer = document.getElementById('lblRecTimer');
  if (lblTimer) lblTimer.textContent = formatRecClock(info.elapsedSec);

  const lblMeta = document.getElementById('lblRecMeta');
  if (lblMeta) {
    const resTag = info.resolution?.height >= 1400 ? '1440p' : (info.resolution?.height >= 1000 ? '1080p' : `${info.resolution?.width || ''}×${info.resolution?.height || ''}`);
    const fmtTag = (info.activeFormat || info.config?.formatPref || 'auto').toUpperCase();
    lblMeta.textContent = `${resTag} · ${info.fps || 60}fps · ${fmtTag}`;
  }

  const btnPause = document.getElementById('btnRecPauseResume');
  if (btnPause) {
    const isPaused = info.state === 'paused';
    btnPause.textContent = isPaused ? '▶' : '⏸';
    btnPause.title = isPaused ? t('rec_resume') : t('rec_pause');
  }

  if (active && !cinemaHudTimerId) {
    cinemaHudTimerId = setInterval(() => {
      if (!cinemaRecorder) return;
      const cur = cinemaRecorder.getState();
      const tEl = document.getElementById('lblRecTimer');
      if (tEl) tEl.textContent = formatRecClock(cur.elapsedSec);
      if (cur.state !== 'recording' && cur.state !== 'paused') {
        clearInterval(cinemaHudTimerId);
        cinemaHudTimerId = null;
      }
    }, 250);
  } else if (!active && cinemaHudTimerId) {
    clearInterval(cinemaHudTimerId);
    cinemaHudTimerId = null;
  }
}

cinemaRecorder = new CinemaRecorder({
  canvas,
  renderNow: () => scene3d.renderNowForRecorder?.(),
  registerPostRenderHook: (fn) => scene3d.setPostRenderHook?.(fn),
  getViewportSize: () => {
    const rect = canvas.getBoundingClientRect();
    return { width: rect.width || window.innerWidth, height: rect.height || window.innerHeight };
  },
  onLockResolution: (w, h) => scene3d.lockRecordingResolution?.(w, h),
  onUnlockResolution: () => scene3d.unlockRecordingResolution?.(),
  getPresentationState: () => ({
    mode: workspaceMode,
    camMode: presState.camMode,
    trackIdx: presState.trackIdx,
    trackKey: presState.tracks[presState.trackIdx]?.key || 'ALL',
    tracksCount: presState.tracks.length
  }),
  getHudStats: () => {
    const m = simEngine.getMetrics();
    const cur = workspaceMode === 'present'
      ? (presState.tracks[presState.trackIdx] || { key: 'ALL', label: t('all_factory') })
      : { key: 'ALL', label: store.factory?.meta?.name || t('all_factory') };
    const rep = m.report || {};
    const scopedSum = (cur.key !== 'ALL' && rep.byLine?.[cur.key]?.summary)
      ? rep.byLine[cur.key].summary
      : (rep.summary || {});
    const outTot = Number(scopedSum.outputTotal || 0);
    const ngTot = Number(scopedSum.ngTotal || 0);
    const liveUph = Number(scopedSum.throughputPerHour || 0);
    const simSec = Number(m.simTime || 0);
    const actualCt = outTot >= 2 && simSec > 0.5 ? (simSec / outTot) : 0;
    const testedTot = outTot + ngTot;
    return {
      running: Boolean(m.running),
      lineName: cur.label || t('all_factory'),
      simTime: simSec,
      outputTotal: outTot,
      uph: liveUph > 0 ? liveUph : (presState.designTargetUph || 0),
      ctSec: actualCt > 0 ? actualCt : (presState.designCtSec || 0),
      yieldPct: testedTot > 0 ? Math.round((outTot / testedTot) * 1000) / 10 : 100
    };
  },
  onStateChange: (info) => syncCinemaRecorderUI(info),
  onAutoStop: () => {}
});

function invalidatePresentationCache() {
  presState.cachedTrackKey = null;
  presState.cachedProfile = null;
  presState.cachedShots = null;
  presState.cachedTotalDur = 0;
  presState.walkColliders = null;
}

function getCachedPresentationTour(forceRefresh = false) {
  const curKey = presState.tracks[presState.trackIdx]?.key || 'ALL';
  if (!forceRefresh && presState.cachedTrackKey === curKey && presState.cachedShots?.length) {
    return {
      prof: presState.cachedProfile,
      shots: presState.cachedShots,
      totalDur: presState.cachedTotalDur
    };
  }
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const prof = scene3d.computeLineCinemaProfile(curKey, lineIdx);
  const shots = buildDirectorShots(prof);
  const totalDur = shots.reduce((s, sh) => s + sh.dur, 0) || 1;
  presState.cachedTrackKey = curKey;
  presState.cachedProfile = prof;
  presState.cachedShots = shots;
  presState.cachedTotalDur = totalDur;
  return { prof, shots, totalDur, lineIdx };
}

function syncViewCubeOffset() {
  if (!viewCubeEl) return;
  // Cố định tuyệt đối ViewCube ở góc phải trên — không bao giờ bị đẩy lệch khi mở Control Panel
  viewCubeEl.classList.remove('shift-left', 'shift-left-wide');
}

function syncViewCubeVisibility() {
  if (viewCubeEl) viewCubeEl.classList.toggle('hidden', !showViewCube);
  const btn = document.getElementById('btnToggleViewCube');
  if (btn) btn.classList.toggle('active', showViewCube);
  syncViewCubeOffset();
}

function syncFloatingLabelsUI() {
  document.getElementById('btnToggleFloatingLabels')?.classList.toggle('active', showFloatingLabels);
  document.getElementById('btnPresLabels')?.classList.toggle('active', showFloatingLabels);
  scene3d.setFloatingLabelsVisible(showFloatingLabels);
}

function setFloatingLabelsEnabled(on) {
  showFloatingLabels = Boolean(on);
  try { localStorage.setItem('fc_show_floating_labels', showFloatingLabels ? '1' : '0'); } catch (_) {}
  syncFloatingLabelsUI();
}

function getActivePresentationBounds() {
  if (workspaceMode === 'present') {
    const cur = presState.tracks[presState.trackIdx];
    if (cur && cur.key !== 'ALL') {
      const idx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
      return scene3d.computeLineBoundsMm(cur.key, idx);
    }
  }
  return null;
}

function flyViewCubeStandard(viewId) {
  if (workspaceMode === 'present' && presState.camMode !== 'free') {
    setPresentationCamMode('free', true);
  }
  const b = getActivePresentationBounds();
  scene3d.flyToStandardView(viewId, b, 380);
}

const viewCube = viewCubeEl
  ? new ViewCube3D(viewCubeEl, scene3d, {
      onViewSelect: (viewId) => flyViewCubeStandard(viewId)
    })
  : null;

scene3d.setCameraChangeCallback((cam) => {
  viewCube?.syncFromCamera?.(cam);
});

document.getElementById('btnToggleViewCube')?.addEventListener('click', () => {
  showViewCube = !showViewCube;
  try { localStorage.setItem('fc_show_viewcube', showViewCube ? '1' : '0'); } catch (_) {}
  syncViewCubeVisibility();
});
document.getElementById('btnToggleFloatingLabels')?.addEventListener('click', () => {
  setFloatingLabelsEnabled(!showFloatingLabels);
});
syncViewCubeVisibility();
syncFloatingLabelsUI();

// ViewCube luôn cố định góc phải trên, không cần dịch theo bảng Control Panel trung tâm
syncViewCubeOffset();

// ---- Tự ẩn toàn bộ thanh công cụ ngoài sau 3.5 giây không thao tác khi đang Trình chiếu ----
function setPresentationChromeIdle(idle) {
  presState.chromeIdle = Boolean(idle);
  document.getElementById('presentDeck')?.classList.toggle('pres-chrome-idle', presState.chromeIdle);
  viewCubeEl?.classList.toggle('pres-chrome-idle', presState.chromeIdle);
  document.getElementById('placeHint')?.classList.toggle('pres-chrome-idle', presState.chromeIdle);
}

function clearPresentationIdleTimer() {
  if (presState.idleTimerId) {
    clearTimeout(presState.idleTimerId);
    presState.idleTimerId = null;
  }
  setPresentationChromeIdle(false);
}

function bumpPresentationActivity() {
  if (workspaceMode !== 'present') return;
  if (presState.chromeIdle) setPresentationChromeIdle(false);
  if (presState.idleTimerId) clearTimeout(presState.idleTimerId);
  presState.idleTimerId = setTimeout(() => {
    if (workspaceMode !== 'present') return;
    const popOpen =
      !document.getElementById('presLinePop')?.classList.contains('hidden') ||
      !document.getElementById('presOptsPop')?.classList.contains('hidden');
    if (popOpen || presState.hoveringChrome || presState.userGrabbing) {
      bumpPresentationActivity();
      return;
    }
    setPresentationChromeIdle(true);
  }, 3500);
}

['presentDeck', 'viewCubeWidget'].forEach((id) => {
  const el = document.getElementById(id);
  el?.addEventListener('pointerenter', () => { presState.hoveringChrome = true; bumpPresentationActivity(); });
  el?.addEventListener('pointerleave', () => { presState.hoveringChrome = false; bumpPresentationActivity(); });
});

let _lastPresMovePing = 0;
window.addEventListener('pointermove', () => {
  if (workspaceMode !== 'present') return;
  const now = performance.now();
  if (now - _lastPresMovePing > 180 || presState.chromeIdle) {
    _lastPresMovePing = now;
    bumpPresentationActivity();
  }
}, { passive: true });
window.addEventListener('pointerdown', () => { if (workspaceMode === 'present') bumpPresentationActivity(); }, { passive: true });
window.addEventListener('wheel', () => { if (workspaceMode === 'present') bumpPresentationActivity(); }, { passive: true });
window.addEventListener('keydown', () => { if (workspaceMode === 'present') bumpPresentationActivity(); });

// ---- Tính toán C.T (Cycle Time nút thắt cổ chai) & Target UPH theo từng chuyền ----
function computeLineDesignKpis(scopeKey) {
  const parts = (store.factory.parts || []).filter(p => p && p.lineId !== 'line-struct' && p.id !== '__ghost__');
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], parts);
  const normScope = (scopeKey && scopeKey !== 'ALL') ? normalizeLabelKey(scopeKey) : 'ALL';
  const scoped = normScope === 'ALL'
    ? parts
    : parts.filter(p => normalizeLabelKey(lineIdx.resolvePartLine(p)?.lineKey || '') === normScope);

  const opGroups = new Map();
  const testGroups = new Map();
  let maxPitchSec = 0;

  for (const p of scoped) {
    const eff = Math.max(0.1, Math.min(2.0, Number(p.efficiencyPct ?? 100) / 100));
    const isOp = p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || Boolean(p.traits?.operator);
    if (isOp && p.opRole !== 'packing') {
      const code = normalizeLabelKey(p.stationCode || p.id);
      const rawCt = p.opRole === 'input'
        ? Math.max(0.3, Number(p.inputCycleSec || p.cycleTimeSec || 1.2))
        : Math.max(0.3, Number(p.cycleTimeSec || 1.2)) + Number(p.pickTimeSec ?? 1.0) + Number(p.placeTimeSec ?? 1.0);
      const g = opGroups.get(code) || { sum: 0, cnt: 0 };
      g.sum += rawCt / eff;
      g.cnt += 1;
      opGroups.set(code, g);
      continue;
    }
    if (p.testCode || p.testTimeSec || isFlexibleMachinePart(p)) {
      const simNode = simEngine.nodes.get(p.id);
      const isInlineAuto = p._effectiveMachineMode === 'inline' || (simNode && (simNode.incomingCount > 0 || simNode.nextPartId) && !simEngine.testStations.has(p.id));
      const procCt = Number(p.cycleTimeSec || p.testTimeSec || p.traits?.processor?.cycle_time_s || 0);
      if (isInlineAuto) {
        if (procCt > 0 && !simNode?.isTunnelOven) {
          const code = normalizeLabelKey(p.testCode || p.stationCode || p.id);
          const g = testGroups.get(code) || { sum: 0, cnt: 0 };
          g.sum += procCt / eff;
          g.cnt += 1;
          testGroups.set(code, g);
        }
        continue;
      }
      if (p.testCode || p.testTimeSec || p.linkedOpId) {
        const code = normalizeLabelKey(p.testCode || p.stationCode || p.id);
        const rawCt = Number(p.handlingTimeSec ?? 1.2) + Number(p.testTimeSec ?? p.cycleTimeSec ?? p.traits?.processor?.cycle_time_s ?? 5.0);
        const g = testGroups.get(code) || { sum: 0, cnt: 0 };
        g.sum += rawCt / eff;
        g.cnt += 1;
        testGroups.set(code, g);
      }
      continue;
    }
    if (Number(p.inputCycleSec) > 0) {
      maxPitchSec = Math.max(maxPitchSec, Number(p.inputCycleSec) / eff);
    }
    if (Number(p.pitchSec) > 0) {
      maxPitchSec = Math.max(maxPitchSec, Number(p.pitchSec));
    }
  }

  let bottleneckCt = 0;
  for (const g of opGroups.values()) {
    const effStationCt = (g.sum / g.cnt) / g.cnt; // Nhiều OP song song cùng trạm chia đôi C.T
    bottleneckCt = Math.max(bottleneckCt, effStationCt);
  }
  for (const g of testGroups.values()) {
    const effTestCt = (g.sum / g.cnt) / g.cnt; // Nhiều khuôn song song cùng mã T chia tải
    bottleneckCt = Math.max(bottleneckCt, effTestCt);
  }
  if (bottleneckCt <= 0) bottleneckCt = maxPitchSec;
  bottleneckCt = bottleneckCt > 0 ? Math.round(bottleneckCt * 10) / 10 : 0;
  const targetUph = bottleneckCt > 0 ? Math.round(3600 / bottleneckCt) : 0;
  return { designCtSec: bottleneckCt, targetUph };
}

// ---- Đạo diễn đa góc quay chuyên nghiệp: luôn căn theo MẶT TRƯỚC OP, quỹ đạo vòng khép kín không quét ngược tầm thấp, chống cắt sàn tầng trên ----
function buildDirectorShots(prof) {
  const L = Math.max(6000, Number(prof.lineLen) || 8000);
  const D = Math.max(3200, Number(prof.lineDepth) || 3800);
  const baseZ = Number(prof.baseElevMm) || 0;
  const ceilZ = Number.isFinite(prof.ceilingClearMm) ? prof.ceilingClearMm : Infinity;
  const clampCamZ = (localH) => {
    const absZ = baseZ + localH;
    return Number.isFinite(ceilZ) ? Math.min(ceilZ, Math.max(baseZ + 1750, absZ)) : absZ;
  };
  const camPt = (alongFrac, frontDist, localHeightMm) => ({
    x: prof.cx + prof.axisU.x * (alongFrac * L) + prof.frontV.x * frontDist,
    y: prof.cy + prof.axisU.y * (alongFrac * L) + prof.frontV.y * frontDist,
    z: clampCamZ(localHeightMm)
  });
  const tgtPt = (alongFrac, frontDist, localHeightMm) => ({
    x: prof.cx + prof.axisU.x * (alongFrac * L) + prof.frontV.x * frontDist,
    y: prof.cy + prof.axisU.y * (alongFrac * L) + prof.frontV.y * frontDist,
    z: baseZ + localHeightMm
  });

  const dHero = Math.max(5400, Math.min(11500, L * 0.54));
  const hHero = Math.max(4600, Math.min(8800, L * 0.38));
  const dTrack = Math.max(3900, Math.min(6800, D * 1.24));
  const hTrack = Math.max(3600, Math.min(5600, D * 1.04));
  const dBird = Math.max(6200, Math.min(13600, L * 0.62));
  const hBird = Math.max(7000, Math.min(12600, L * 0.62));

  // Khóa điểm nối liên tục tuyệt đối giữa 5 cảnh (s[i+1].from === s[i].to, s[4].to === s[0].from) -> triệt tiêu nhảy/thu phóng đột ngột!
  const p0 = camPt(-0.46, dHero * 0.96, hHero * 0.94);
  const t0 = tgtPt(-0.32, 0, 950);
  const p1 = camPt(-0.14, dTrack * 1.06, hTrack * 1.06);
  const t1 = tgtPt(-0.08, 0, 950);
  const p2 = camPt(+0.24, dTrack * 1.06, hTrack * 1.06);
  const t2 = tgtPt(+0.26, 0, 950);
  const p3 = camPt(+0.50, dTrack * 1.18, hTrack * 1.18);
  const t3 = tgtPt(+0.44, 0, 980);
  const p4 = camPt(+0.20, dBird * 0.98, hBird * 0.98);
  const t4 = tgtPt(+0.06, 0, 900);

  return [
    { dur: 11.5, fromPos: p0, toPos: p1, fromTgt: t0, toTgt: t1 },
    { dur: 13.5, fromPos: p1, toPos: p2, fromTgt: t1, toTgt: t2 },
    { dur: 11.0, fromPos: p2, toPos: p3, fromTgt: t2, toTgt: t3 },
    { dur: 11.5, fromPos: p3, toPos: p4, fromTgt: t3, toTgt: t4 },
    { dur: 11.5, fromPos: p4, toPos: p0, fromTgt: t4, toTgt: t0 }
  ];
}

function easeInOutCubic(u) {
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}
function lerpPt(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

// ---- Va chạm vật lý cho chế độ Đi bộ (hộp OBB xoay chính xác, tường đã đục lỗ cửa, lan can, vách ngăn, kệ pallet, xe & pallet động) ----
function isWalkPointBlocked(wxM, wzM, colliders, curElevM = null) {
  if (!colliders) return false;
  const checkY = Number.isFinite(curElevM);
  const bodyMinY = checkY ? curElevM + 0.12 : -Infinity;
  const bodyMaxY = checkY ? curElevM + 1.65 : Infinity;
  const activeSim = typeof simEngine !== 'undefined' ? simEngine : null;
  const liveContainers = activeSim?.containers || null;
  const walkPadM = Number.isFinite(colliders.padM) ? colliders.padM : 0.28;

  for (const box of colliders.boxes || []) {
    if (checkY && Number.isFinite(box.minY) && Number.isFinite(box.maxY)) {
      if (box.maxY <= bodyMinY || box.minY >= bodyMaxY) continue;
    }
    if (wxM < box.minX || wxM > box.maxX || wzM < box.minZ || wzM > box.maxZ) continue;
    if (box.isDynamicContainer && box.partId && liveContainers) {
      const liveCnt = liveContainers.get(box.partId);
      if (liveCnt && (liveCnt.carriedByAgvId || liveCnt.movedAway || liveCnt.carriedByOpId)) {
        continue;
      }
    }
    if (box.ux !== undefined) {
      const dx = wxM - box.cx;
      const dz = wzM - box.cz;
      const lx = dx * box.ux + dz * box.uz;
      const lz = dx * box.vx + dz * box.vz;
      if (Math.abs(lx) <= box.hl && Math.abs(lz) <= box.hw) return true;
    } else {
      return true;
    }
  }

  // Va chạm trực tiếp với Pallet / Thùng đã di dời sang tọa độ mới trong lúc mô phỏng
  if (liveContainers && liveContainers.size > 0) {
    for (const c of liveContainers.values()) {
      if (!c || !c.movedAway || c.carriedByAgvId || c.carriedByOpId || !c.curWorldPosM) continue;
      const cMinY = Number(c.curWorldPosM.y) || 0;
      const cMaxY = cMinY + Math.max(0.15, (Number(c.part?.h) || 500) * MM);
      if (checkY && (cMaxY <= bodyMinY || cMinY >= bodyMaxY)) continue;
      const hl = Math.max(0.15, (Number(c.part?.l) || 1000) * 0.5 * MM) + walkPadM;
      const hw = Math.max(0.15, (Number(c.part?.w) || 800) * 0.5 * MM) + walkPadM;
      const dx = wxM - c.curWorldPosM.x;
      const dz = wzM - c.curWorldPosM.z;
      const r = -(Number(c.curRotY) || 0);
      const cosR = Math.cos(r);
      const sinR = Math.sin(r);
      const lx = dx * cosR + dz * sinR;
      const lz = -dx * sinR + dz * cosR;
      if (Math.abs(lx) <= hl && Math.abs(lz) <= hw) return true;
    }
  }

  // Va chạm trực tiếp với Xe nâng / AGV đang vận hành theo tọa độ sống
  const liveAgvs = activeSim?.agvs;
  if (Array.isArray(liveAgvs) && liveAgvs.length > 0) {
    for (let i = 0; i < liveAgvs.length; i++) {
      const v = liveAgvs[i];
      const vPos = v?.curPosM || v?.curPos;
      if (!vPos) continue;
      const vMinY = Number(vPos.y) || 0;
      const vMaxY = vMinY + Math.max(0.45, (Number(v.part?.h) || 1800) * MM);
      if (checkY && (vMaxY <= bodyMinY || vMinY >= bodyMaxY)) continue;
      const rawL = Math.max(Number(v.part?.l) || 1400, Number(v.part?.w) || 900) * 0.5 * MM;
      const rawW = Math.min(Number(v.part?.l) || 1400, Number(v.part?.w) || 900) * 0.5 * MM;
      const hl = Math.max(0.36, rawL) + walkPadM;
      const hw = Math.max(0.30, rawW) + walkPadM;
      const yaw = Number(v.yawRad ?? v.curRotY ?? 0);
      const ux = Math.sin(yaw);
      const uz = Math.cos(yaw);
      const vx = Math.cos(yaw);
      const vz = -Math.sin(yaw);
      const dx = wxM - vPos.x;
      const dz = wzM - vPos.z;
      const lx = dx * ux + dz * uz;
      const lz = dx * vx + dz * vz;
      if (Math.abs(lx) <= hl && Math.abs(lz) <= hw) return true;
    }
  }

  for (const seg of colliders.wallSegs || []) {
    if (checkY && Number.isFinite(seg.minY) && Number.isFinite(seg.maxY)) {
      if (seg.maxY <= bodyMinY || seg.minY >= bodyMaxY) continue;
    }
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const lenSq = dx * dx + dz * dz || 1e-6;
    const tProj = Math.max(0, Math.min(1, ((wxM - seg.x1) * dx + (wzM - seg.z1) * dz) / lenSq));
    const cx = seg.x1 + dx * tProj;
    const cz = seg.z1 + dz * tProj;
    const d2 = (wxM - cx) * (wxM - cx) + (wzM - cz) * (wzM - cz);
    if (d2 < seg.r * seg.r) return true;
  }
  return false;
}

function findRaisedLandingSlabAtM(wxM, wzM, levelId, curElevM, marginM = 0.25) {
  let best = null;
  let bestDiff = 0.49;
  for (const s of store.factory?.slabs || []) {
    if (!s) continue;
    const szMm = Number(s.z) || 0;
    if (szMm <= 350) continue;
    const sLvId = s.levelId || 'lv-1';
    if (store.isLevelShown && !store.isLevelShown(sLvId)) continue;
    const sLvElevMm = store.getLevelElevationMm?.(sLvId) || 0;
    const elevM = (sLvElevMm + szMm) * MM;
    const diff = Math.abs(elevM - curElevM);
    if (diff > bestDiff) continue;
    if (pointInSlab2D(wxM / MM, wzM / MM, s, marginM / MM)) {
      bestDiff = diff;
      best = { slab: s, elevM, levelId: sLvId };
    }
  }
  return best;
}

function isWalkPointOnLevelSlab(wxM, wzM, levelId, marginM = 0.45, curElevM = null) {
  const lvId = levelId || store.activeLevelId || 'lv-1';
  const lvElevMm = store.getLevelElevationMm?.(lvId) || 0;
  const slabs = (store.factory?.slabs || []).filter(s => s && (s.levelId || 'lv-1') === lvId);
  if (!slabs.length) return true;
  const hasCur = Number.isFinite(curElevM);
  for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i];
    const szMm = Number(s.z) || 0;
    if (hasCur) {
      if (Math.abs((lvElevMm + szMm) * MM - curElevM) > 0.48) continue;
    } else if (szMm > 350) {
      continue;
    }
    const wM = (s.w || 0) * MM;
    const dM = (s.d || 0) * MM;
    const effMarginMm = Math.min(marginM, wM * 0.35, dM * 0.35) / MM;
    if (pointInSlab2D(wxM / MM, wzM / MM, s, effMarginMm)) {
      return true;
    }
  }
  return false;
}

function findClearWalkSpawn(prof, colliders) {
  const lvId = store.activeLevelId || prof?.levelId || 'lv-1';
  const slabsOnLv = (store.factory?.slabs || []).filter(s => s && (s.levelId || 'lv-1') === lvId);
  const L = Math.max(4000, Number(prof?.lineLen) || 8000);
  const axisUx = Number(prof?.axisU?.x ?? 1);
  const axisUy = Number(prof?.axisU?.y ?? 0);
  const frontVx = Number(prof?.frontV?.x ?? 0);
  const frontVy = Number(prof?.frontV?.y ?? 1);
  const focusCxMm = Number.isFinite(prof?.cx)
    ? prof.cx
    : (slabsOnLv[0] ? (slabsOnLv[0].x + slabsOnLv[0].w * 0.5) : 12000);
  const focusCyMm = Number.isFinite(prof?.cy)
    ? prof.cy
    : (slabsOnLv[0] ? (slabsOnLv[0].y + slabsOnLv[0].d * 0.5) : 8000);

  const lvElevM = (store.getLevelElevationMm?.(lvId) || 0) * MM;
  const isClearInterior = (wxM, wzM, marginM = 0.52) =>
    isWalkPointOnLevelSlab(wxM, wzM, lvId, marginM) && !isWalkPointBlocked(wxM, wzM, colliders, lvElevM);

  const buildPoseMm = (cxMm, cyMm, lookXMm = focusCxMm, lookYMm = focusCyMm) => {
    let lookDx = lookXMm - cxMm;
    let lookDy = lookYMm - cyMm;
    let ld = Math.hypot(lookDx, lookDy);
    if (ld < 50) {
      lookDx = -frontVx || axisUx || 0;
      lookDy = -frontVy || axisUy || -1;
      ld = Math.hypot(lookDx, lookDy) || 1;
    }
    return {
      camPos: { x: cxMm, y: cyMm, z: 1620 },
      camTgt: { x: cxMm + (lookDx / ld) * 1300, y: cyMm + (lookDy / ld) * 1300, z: 1500 }
    };
  };

  // 1. Ưu tiên đứng ngay tại hành lang trên mặt sàn gần tâm nhìn hiện tại của camera (nếu tâm nhìn đang nằm trong sàn tầng này)
  if (scene3d?.controls?.target && scene3d?.camera) {
    const tXm = scene3d.controls.target.x;
    const tZm = scene3d.controls.target.z;
    if (isWalkPointOnLevelSlab(tXm, tZm, lvId, 0.25)) {
      const camDx = tXm - scene3d.camera.position.x;
      const camDz = tZm - scene3d.camera.position.z;
      const baseAng = Math.atan2(camDz, camDx);
      const lookFarXMm = (tXm + (Math.cos(baseAng) * 2.5)) / MM;
      const lookFarYMm = (tZm + (Math.sin(baseAng) * 2.5)) / MM;
      if (isClearInterior(tXm, tZm, 0.50)) {
        return buildPoseMm(tXm / MM, tZm / MM, lookFarXMm, lookFarYMm);
      }
      const radiiM = [0.9, 1.8, 2.7, 3.6, 4.8];
      const angSteps = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
      for (const rM of radiiM) {
        for (const aStep of angSteps) {
          const ang = baseAng + Math.PI + aStep * (Math.PI / 6);
          const wxM = tXm + Math.cos(ang) * rM;
          const wzM = tZm + Math.sin(ang) * rM;
          if (isClearInterior(wxM, wzM, 0.50)) {
            return buildPoseMm(wxM / MM, wzM / MM, tXm / MM, tZm / MM);
          }
        }
      }
    }
  }

  // 2. Quét hành lang nội bộ sát trước/sau chuyền đang chọn (1.3m .. 6.2m, bắt buộc nằm gọn trong mặt sàn tầng!)
  const distsMm = [1350, 1950, 2600, 3300, 4100, 5000, 6200];
  const alongFracs = [-0.34, -0.16, 0, 0.16, 0.34];
  for (const dist of distsMm) {
    for (const side of [1, -1]) {
      for (const af of alongFracs) {
        const cx = focusCxMm + axisUx * (af * L) + frontVx * (dist * side);
        const cy = focusCyMm + axisUy * (af * L) + frontVy * (dist * side);
        if (isClearInterior(cx * MM, cy * MM, 0.52)) {
          return buildPoseMm(cx, cy, focusCxMm + axisUx * (af * L), focusCyMm + axisUy * (af * L));
        }
      }
    }
  }

  // 3. Quét dọc lối đi chính 5S / hành lang đi bộ (aisle_5s, walkway, green_walkway, yellow_aisle) trên tầng hiện tại
  for (const path of store.factory?.paths || []) {
    if (!path || (path.levelId || 'lv-1') !== lvId) continue;
    if (path.kind !== 'aisle_5s' && path.kind !== 'walkway') continue;
    const pts = path.points || [];
    for (let i = 0; i < pts.length; i++) {
      const pxMm = pts[i].x;
      const pyMm = pts[i].y;
      if (isClearInterior(pxMm * MM, pyMm * MM, 0.45)) {
        const nxt = pts[i + 1] || pts[i - 1] || { x: focusCxMm, y: focusCyMm };
        return buildPoseMm(pxMm, pyMm, nxt.x, nxt.y);
      }
      if (i + 1 < pts.length) {
        const mxMm = (pxMm + pts[i + 1].x) * 0.5;
        const myMm = (pyMm + pts[i + 1].y) * 0.5;
        if (isClearInterior(mxMm * MM, myMm * MM, 0.45)) {
          return buildPoseMm(mxMm, myMm, pts[i + 1].x, pts[i + 1].y);
        }
      }
    }
  }
  for (const fm of store.factory?.floorMarkings || []) {
    if (!fm || (fm.levelId || 'lv-1') !== lvId) continue;
    if (fm.markingType !== 'green_walkway' && fm.markingType !== 'yellow_aisle') continue;
    const fxMm = fm.x + (fm.w || 1500) * 0.5;
    const fyMm = fm.y + (fm.d || 1500) * 0.5;
    if (isClearInterior(fxMm * MM, fyMm * MM, 0.45)) {
      return buildPoseMm(fxMm, fyMm, focusCxMm, focusCyMm);
    }
  }

  // 4. Quét lưới xoắn ốc chắc chắn 100% bên trong lòng tấm sàn của tầng (tuyệt đối KHÔNG BAO GIỜ đẩy ra ngoài tường bao!)
  const sortedSlabs = [...slabsOnLv].sort((a, b) => (b.w * b.d) - (a.w * a.d));
  for (const s of sortedSlabs) {
    const scxM = (s.x + s.w * 0.5) * MM;
    const sczM = (s.y + s.d * 0.5) * MM;
    const maxRx = Math.max(1.0, (s.w * MM) * 0.5 - 0.55);
    const maxRz = Math.max(1.0, (s.d * MM) * 0.5 - 0.55);
    const maxSteps = Math.ceil(Math.max(maxRx, maxRz) / 1.4);
    for (let r = 0; r <= maxSteps; r++) {
      for (let ix = -r; ix <= r; ix++) {
        for (let iz = -r; iz <= r; iz++) {
          if (r > 0 && Math.abs(ix) !== r && Math.abs(iz) !== r) continue;
          const wxM = scxM + ix * 1.4;
          const wzM = sczM + iz * 1.4;
          if (isClearInterior(wxM, wzM, 0.45)) {
            return buildPoseMm(wxM / MM, wzM / MM, focusCxMm, focusCyMm);
          }
        }
      }
    }
  }

  if (sortedSlabs.length) {
    const s0 = sortedSlabs[0];
    return buildPoseMm(s0.x + s0.w * 0.5, s0.y + s0.d * 0.5, focusCxMm, focusCyMm);
  }
  return buildPoseMm(focusCxMm, focusCyMm, focusCxMm + axisUx * 1300, focusCyMm + axisUy * 1300);
}

function restoreOrbitControlLimits() {
  if (!scene3d.controls) return;
  scene3d.controls.minDistance = 1.6;
  scene3d.controls.maxDistance = 420.0;
  scene3d.controls.enabled = true;
}

function sampleStairPartPoseM(p, wxM, wzM, lvElevMm) {
  if (!isStairPart(p)) return null;
  const sm = getStairGeometryMetrics(p);
  const loc = worldToPartLocal2D(p, wxM / MM, wzM / MM);
  const baseMm = lvElevMm + (Number(p.z) || 0);
  const pad = 260;

  if (sm.shape === 'stairs_l') {
    const cxInner = sm.L * 0.5 - sm.fw;
    const czInner = -sm.W * 0.5 + sm.fw;
    const fwHalf = sm.fw * 0.5 + pad;
    const inLow = loc.lx >= -sm.L * 0.5 - pad && loc.lx <= cxInner && Math.abs(loc.lz - sm.lowLaneZ) <= fwHalf;
    const inMid = loc.lx >= sm.midLandingRect.lxMin && loc.lx <= sm.midLandingRect.lxMax + pad && loc.lz >= sm.midLandingRect.lzMin - pad && loc.lz <= sm.midLandingRect.lzMax;
    const inUp = loc.lz >= czInner && loc.lz <= sm.W * 0.5 - sm.topLand + pad && Math.abs(loc.lx - sm.highLaneX) <= fwHalf;
    const inTop = loc.lx >= sm.landingRect.lxMin - pad && loc.lx <= sm.landingRect.lxMax + pad && loc.lz >= sm.landingRect.lzMin - pad && loc.lz <= sm.landingRect.lzMax + pad;
    if (!inLow && !inMid && !inUp && !inTop) return null;
    if (loc.lx < cxInner - 90 && loc.lz > czInner + 90) return null;
    let t;
    if (loc.lz <= czInner || (loc.lx < cxInner && (loc.lz - czInner) <= (cxInner - loc.lx))) {
      t = 0.5 * Math.max(0, Math.min(1, (loc.lx + sm.L * 0.5) / Math.max(300, sm.runL)));
    } else {
      const upRun = Math.max(300, sm.W - sm.fw - sm.topLand);
      t = 0.5 + 0.5 * Math.max(0, Math.min(1, (loc.lz - czInner) / upRun));
    }
    return { elevM: (baseMm + t * sm.H) * MM, t };
  }

  if (sm.shape === 'stairs_u') {
    const fwHalf = Math.min(sm.fw * 0.5 + pad * 0.7, Math.max(sm.fw * 0.5, Math.abs(sm.laneLowZ) - 10));
    const inLow = loc.lx >= -sm.L * 0.5 - pad && loc.lx <= sm.L * 0.5 - sm.midL && Math.abs(loc.lz - sm.laneLowZ) <= fwHalf;
    const inMid = loc.lx >= sm.midLandingRect.lxMin && loc.lx <= sm.midLandingRect.lxMax + pad && loc.lz >= sm.midLandingRect.lzMin - pad && loc.lz <= sm.midLandingRect.lzMax + pad;
    const inUp = loc.lx >= -sm.L * 0.5 + sm.topL - pad && loc.lx <= sm.L * 0.5 - sm.midL && Math.abs(loc.lz - sm.laneHighZ) <= fwHalf;
    const inTop = loc.lx >= sm.landingRect.lxMin - pad && loc.lx <= sm.landingRect.lxMax + pad && loc.lz >= sm.landingRect.lzMin - pad && loc.lz <= sm.landingRect.lzMax + pad;
    if (!inLow && !inMid && !inUp && !inTop) return null;
    let t;
    if (loc.lx >= sm.L * 0.5 - sm.midL) {
      t = 0.5;
    } else if (loc.lz <= 0) {
      t = 0.5 * Math.max(0, Math.min(1, (loc.lx + sm.L * 0.5) / Math.max(300, sm.runL)));
    } else {
      const upRun = Math.max(300, sm.L - sm.midL - sm.topL);
      t = 0.5 + 0.5 * Math.max(0, Math.min(1, ((sm.L * 0.5 - sm.midL) - loc.lx) / upRun));
    }
    return { elevM: (baseMm + t * sm.H) * MM, t };
  }

  const halfL = sm.L * 0.5;
  const halfW = sm.W * 0.5;
  if (Math.abs(loc.lx) <= halfL + 320 && Math.abs(loc.lz) <= halfW + pad) {
    const t = Math.max(0, Math.min(1, (loc.lx + halfL) / Math.max(600, sm.runL)));
    return { elevM: (baseMm + t * sm.H) * MM, t };
  }
  return null;
}

function resolveWalkStairPose(wxM, wzM, activeLevelId, curElevM = null) {
  const levels = store.factory?.levels || [];
  const refElevM = Number.isFinite(curElevM)
    ? curElevM
    : (store.getLevelElevationMm?.(activeLevelId) || 0) * MM;
  let best = null;
  let bestDiffM = 1.21;
  for (const p of store.factory?.parts || []) {
    if (!isStairPart(p)) continue;
    const fromLvId = p.levelId || 'lv-1';
    const lvElevMm = store.getLevelElevationMm?.(fromLvId) || 0;
    const sample = sampleStairPartPoseM(p, wxM, wzM, lvElevMm);
    if (!sample) continue;
    const diffM = Math.abs(sample.elevM - refElevM);
    if (diffM > 1.20 || diffM >= bestDiffM) continue;
    bestDiffM = diffM;
    let destLvId = null;
    if (levels.length >= 2 && (sample.t >= 0.86 || sample.t <= 0.14)) {
      let bestLvDiffM = 0.38;
      for (const lv of levels) {
        if (!lv || lv.id === activeLevelId) continue;
        const lvM = (store.getLevelElevationMm?.(lv.id) || 0) * MM;
        const dLv = Math.abs(sample.elevM - lvM);
        if (dLv <= bestLvDiffM) {
          bestLvDiffM = dLv;
          destLvId = lv.id;
        }
      }
    }
    best = {
      part: p,
      fromLvId,
      t: sample.t,
      elevM: sample.elevM,
      destLvId
    };
  }
  return best;
}

function applyFpsCameraPose() {
  if (scene3d.mode !== 'three' || !scene3d.camera || !presState.walkPosM) return;
  const activeLvId = store.activeLevelId || 'lv-1';
  const baseLvElevM = store.getLevelElevationMm(activeLvId) * MM;
  const curElevM = Number.isFinite(presState.walkElevM) ? presState.walkElevM : baseLvElevM;
  const stairPose = resolveWalkStairPose(presState.walkPosM.x, presState.walkPosM.z, activeLvId, curElevM);
  const landingPose = !stairPose ? findRaisedLandingSlabAtM(presState.walkPosM.x, presState.walkPosM.z, activeLvId, curElevM, 0.22) : null;
  const floorElevM = stairPose ? stairPose.elevM : (landingPose ? landingPose.elevM : baseLvElevM);
  presState.walkElevM = floorElevM;
  const bob = Math.sin(presState.walkBobPhase * 2) * 0.015 * presState.walkMoveFactor;
  const eyeX = presState.walkPosM.x;
  const eyeY = floorElevM + 1.62 + bob;
  const eyeZ = presState.walkPosM.z;

  const cp = Math.cos(presState.walkPitch);
  const sp = Math.sin(presState.walkPitch);
  const sy = Math.sin(presState.walkYaw);
  const cy = Math.cos(presState.walkYaw);
  const dirX = -sy * cp;
  const dirY = sp;
  const dirZ = -cy * cp;

  scene3d.camera.position.set(eyeX, eyeY, eyeZ);
  scene3d.camera.lookAt(eyeX + dirX * 2.5, eyeY + dirY * 2.5, eyeZ + dirZ * 2.5);
  if (scene3d.controls) {
    scene3d.controls.target.set(eyeX + dirX * 2.5, eyeY + dirY * 2.5, eyeZ + dirZ * 2.5);
  }
  scene3d._syncPoseFromThreeCamera();
  scene3d.updateFpsWorkerPose(
    { x: eyeX, y: eyeY, z: eyeZ },
    presState.walkYaw,
    presState.walkPitch,
    presState.walkBobPhase,
    presState.walkMoveFactor,
    presState.walkIdleClock,
    floorElevM
  );
  scene3d._notifyCameraChange();
  scene3d.requestRender();
}

function enterFpsWalkMode(prof) {
  scene3d.cancelCameraFly();
  presState.walkColliders = scene3d.getWalkColliders(0.28);
  const sp = findClearWalkSpawn(prof, presState.walkColliders);
  presState.walkPosM = { x: sp.camPos.x * MM, z: sp.camPos.y * MM };
  presState.walkElevM = (store.getLevelElevationMm?.(store.activeLevelId || 'lv-1') || 0) * MM;
  const dx = (sp.camTgt.x - sp.camPos.x) * MM;
  const dz = (sp.camTgt.y - sp.camPos.y) * MM;
  presState.walkYaw = Math.atan2(-dx, -dz);
  presState.walkPitch = -0.07;
  presState.walkBobPhase = 0;
  presState.walkMoveFactor = 0;
  presState.walkLookDrag = null;
  if (scene3d.controls) scene3d.controls.enabled = false;
  scene3d.setFpsWalkActive(true);
  document.getElementById('fpsReticle')?.classList.remove('hidden');
  applyFpsCameraPose();
}

function exitFpsWalkMode() {
  presState.walkLookDrag = null;
  presState.walkKeys.clear();
  presState.walkMoveFactor = 0;
  document.getElementById('fpsReticle')?.classList.add('hidden');
  scene3d.setFpsWalkActive(false);
  restoreOrbitControlLimits();
  if (scene3d.controls) scene3d.controls.update();
}

function buildPresentationPlaylist() {
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  const allLines = lineIdx.productionLines || [];
  const activeSet = simEngine.activeLineKeys;
  const scopedLines = (activeSet instanceof Set && activeSet.size > 0)
    ? allLines.filter(ln => activeSet.has(normalizeLabelKey(ln.lineKey)))
    : allLines;

  const actWs = store.getActiveWorkshop?.();
  const slabWsName = (store.factory.slabs || []).find(s => s?.workshopName)?.workshopName || '';
  const wsTitle = String(actWs?.customName || slabWsName || store.factory.meta?.name || t('all_factory')).trim();

  const tracks = [{
    key: 'ALL',
    code: 'ALL',
    label: wsTitle,
    lineName: wsTitle,
    modelName: '',
    yellowLengthM: 0
  }];
  for (const ln of scopedLines) {
    const cleanLineName = String(ln.lineCode || ln.code || '').trim() || t('line_prefix');
    const cleanModel = String(ln.modelName || ln.segments?.[0] || '').trim();
    const lbl = ln.isAutoUnnamed ? cleanLineName : `${cleanLineName}${cleanModel ? ` / ${cleanModel}` : ''}`;
    tracks.push({
      key: ln.lineKey,
      code: ln.lineCode,
      label: lbl,
      lineName: cleanLineName,
      modelName: cleanModel,
      yellowLengthM: Number(ln.yellowLengthM || 0)
    });
  }
  presState.tracks = tracks;
  if (presState.trackIdx >= tracks.length) presState.trackIdx = 0;
  renderPresentationPlaylistPop();
  return { tracks, lineIdx };
}

function renderPresentationPlaylistPop() {
  const pop = document.getElementById('presLinePop');
  if (!pop) return;
  pop.innerHTML = presState.tracks.map((tr, i) => `
    <button type="button" class="pd-line-opt ${i === presState.trackIdx ? 'active' : ''}" data-pres-track="${i}">
      <span>${_escRes(tr.label)}</span>
      <small>${i + 1}/${presState.tracks.length}</small>
    </button>
  `).join('');
}

function _buildSparkSvgPaths(vals) {
  const w = 220;
  const h = 26;
  if (!vals || vals.length < 2) {
    return { areaD: '', lineD: '', lx: 0, ly: 0, showDot: false };
  }
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] < min) min = vals[i];
    if (vals[i] > max) max = vals[i];
  }
  min -= 4;
  max += 4;
  const span = Math.max(1, max - min);
  let lineD = '';
  let lx = 0;
  let ly = 0;
  for (let i = 0; i < vals.length; i++) {
    const x = (i / Math.max(1, vals.length - 1)) * w;
    const y = h - ((vals[i] - min) / span) * (h - 3) - 1.5;
    lineD += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    lx = x;
    ly = y;
  }
  const areaD = `${lineD} L${w},${h} L0,${h} Z`;
  return { areaD, lineD, lx, ly, showDot: true };
}

function updatePresentationCardStatic() {
  const cur = presState.tracks[presState.trackIdx] || { key: 'ALL', label: t('all_factory'), lineName: t('all_factory'), modelName: '', yellowLengthM: 0 };
  const idxShort = `${presState.trackIdx + 1}/${Math.max(1, presState.tracks.length)}`;

  const elName = document.getElementById('lblPresLineName');
  const elModel = document.getElementById('lblPresModelName');
  const wsBody = document.getElementById('plcWorkshopBody');
  const lineBody = document.getElementById('plcLineBody');
  const dIdx = document.getElementById('lblPresDeckIdx');
  const dName = document.getElementById('lblPresDeckName');
  const isWorkshop = cur.key === 'ALL';

  if (elName) elName.textContent = cur.lineName || cur.label;
  if (elModel) {
    const showModel = !isWorkshop && Boolean(cur.modelName);
    elModel.textContent = showModel ? cur.modelName : '';
    elModel.classList.toggle('hidden', !showModel);
  }
  wsBody?.classList.toggle('hidden', !isWorkshop);
  lineBody?.classList.toggle('hidden', isWorkshop);
  if (dIdx) dIdx.textContent = idxShort;
  if (dName) dName.textContent = cur.label;

  const bom = computeLineResourceSummary(
    store.factory.parts || [],
    store.factory.floorMarkings || [],
    cur.key
  );
  const totalOps = Number(bom.totals?.totalOperators || 0);
  if (isWorkshop) {
    const elWsLines = document.getElementById('plcWsLines');
    const elWsOps = document.getElementById('plcWsOps');
    const lineCount = Math.max(0, presState.tracks.filter(tr => tr.key !== 'ALL').length);
    if (elWsLines) elWsLines.textContent = String(lineCount);
    if (elWsOps) elWsOps.textContent = String(totalOps);
  } else {
    const elLen = document.getElementById('plcLineLenM');
    const elOps = document.getElementById('plcOps');
    const lineLenM = Number(cur.yellowLengthM) > 0
      ? Number(cur.yellowLengthM)
      : Number(bom.totals?.totalConveyorMeters || 0);
    if (elLen) elLen.textContent = lineLenM.toFixed(1);
    if (elOps) elOps.textContent = String(totalOps);

    const balData = computeLineBalanceData(
      store.factory.parts || [],
      store.factory.floorMarkings || [],
      cur.key,
      bom
    );
    const lbe = Math.max(0, Math.min(100, Number(balData?.lbePct || 0)));
    const elBalPct = document.getElementById('plcBalancePct');
    const elBalBar = document.getElementById('plcBalanceBar');
    if (elBalPct) {
      elBalPct.textContent = `${lbe.toFixed(1)}%`;
      elBalPct.dataset.tier = lbe >= 85 ? 'ok' : (lbe >= 70 ? 'warn' : 'bad');
    }
    if (elBalBar) {
      elBalBar.style.transform = `scaleX(${(lbe / 100).toFixed(3)})`;
      elBalBar.dataset.tier = lbe >= 85 ? 'ok' : (lbe >= 70 ? 'warn' : 'bad');
    }
  }

  if (presState.lastSparkTrackKey !== cur.key) {
    presState.lastSparkTrackKey = cur.key;
    presState.uphSparkHistory = [];
    presState.lastSparkSampleTs = 0;
  }

  const dk = computeLineDesignKpis(cur.key);
  presState.designCtSec = dk.designCtSec;
  presState.designTargetUph = dk.targetUph;
}

function updatePresentationMetricsUI(m) {
  if (workspaceMode !== 'present' || !m) return;
  const cur = presState.tracks[presState.trackIdx] || { key: 'ALL' };
  const rep = m.report || {};
  const scopedSum = (cur.key !== 'ALL' && rep.byLine?.[cur.key]?.summary)
    ? rep.byLine[cur.key].summary
    : (rep.summary || {});

  const outTot = Number(scopedSum.outputTotal || 0);
  const simSec = Number(m.simTime || 0);
  const liveUph = Number(scopedSum.throughputPerHour || 0);

  const actualCt = outTot >= 2 && simSec > 0.5 ? (simSec / outTot) : 0;
  const displayCt = actualCt > 0 ? actualCt : presState.designCtSec;
  const displayUph = liveUph > 0 ? liveUph : presState.designTargetUph;

  if (cur.key !== 'ALL') {
    const elCtVal = document.getElementById('plcCtVal');
    const elUphVal = document.getElementById('plcUphVal');
    if (elCtVal) elCtVal.textContent = displayCt > 0 ? displayCt.toFixed(1) : '—';
    if (elUphVal) elUphVal.textContent = displayUph > 0 ? displayUph.toLocaleString('en-US') : '0';

    const nowTs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (!presState.lastSparkSampleTs || (nowTs - presState.lastSparkSampleTs) >= 950) {
      presState.lastSparkSampleTs = nowTs;
      const sampleVal = Math.max(0, Number(displayUph || 0));
      if (!presState.uphSparkHistory.length) {
        presState.uphSparkHistory.push(sampleVal, sampleVal);
      } else {
        presState.uphSparkHistory.push(sampleVal);
        if (presState.uphSparkHistory.length > 16) presState.uphSparkHistory.shift();
      }
      const sp = _buildSparkSvgPaths(presState.uphSparkHistory);
      document.getElementById('plcSparkArea')?.setAttribute('d', sp.areaD);
      document.getElementById('plcSparkLine')?.setAttribute('d', sp.lineD);
      const dotEl = document.getElementById('plcSparkDot');
      if (dotEl) {
        dotEl.setAttribute('cx', sp.lx.toFixed(1));
        dotEl.setAttribute('cy', sp.ly.toFixed(1));
        dotEl.setAttribute('opacity', sp.showDot ? '1' : '0');
      }
    }
  }

  const pBtn = document.getElementById('btnPresPlay');
  if (pBtn) {
    const pKey = `${getLang()}|${m.running ? 1 : 0}`;
    pBtn.classList.toggle('running', Boolean(m.running));
    if (pBtn.dataset.uiKey !== pKey) {
      pBtn.dataset.uiKey = pKey;
      pBtn.innerHTML = `${iconSvg(m.running ? 'pause' : 'play', 'ico sm')} <span>${m.running ? t('pause') : t('play')}</span>`;
    }
  }
  const sBtn = document.getElementById('btnPresSpeed');
  if (sBtn) {
    const sv = Number(m.speed ?? 1);
    const sTxt = `${Number.isInteger(sv) ? sv : sv.toFixed(1)}×`;
    if (sBtn.textContent !== sTxt) sBtn.textContent = sTxt;
  }
}

function selectPresentationTrack(nextIdx, flyMs = 1150) {
  if (!presState.tracks.length) buildPresentationPlaylist();
  const len = presState.tracks.length;
  presState.trackIdx = ((nextIdx % len) + len) % len;
  presState.tourElapsed = 0;
  presState.tourShotIdx = -1;
  presState.tourBlendFrom = null;
  presState.autoNextTimer = 0;
  const cur = presState.tracks[presState.trackIdx];
  let tourData = getCachedPresentationTour(true);

  // Đồng bộ tầng tự động cho nhà máy đa tầng: xem Toàn xưởng hiển thị đủ 3 tầng; xem từng chuyền cắt mở sàn trần tầng trên để góc máy thoáng sáng tuyệt đối
  if ((store.factory.levels?.length || 1) > 1) {
    let lvChanged = false;
    if (cur.key === 'ALL') {
      if (store.levelViewMode !== 'all') {
        store.levelViewMode = 'all';
        lvChanged = true;
      }
    } else if (tourData.prof?.levelId) {
      if (store.activeLevelId !== tourData.prof.levelId) {
        store.activeLevelId = tourData.prof.levelId;
        lvChanged = true;
      }
      if (store.levelViewMode !== 'cutaway') {
        store.levelViewMode = 'cutaway';
        lvChanged = true;
      }
    }
    if (lvChanged) {
      syncGroundPlaneToActiveLevel();
      store.emit('visibility');
      tourData = getCachedPresentationTour(true);
    }
  }
  const { prof, shots, lineIdx } = tourData;

  // Cô lập / làm nổi bật đúng chuyền đang chọn & bay tới góc chéo cao đối diện MẶT TRƯỚC OP!
  scene3d.setLineSpotlight(cur.key === 'ALL' ? null : cur.key, presState.solo, lineIdx);

  if (presState.camMode === 'walk') {
    enterFpsWalkMode(prof);
  } else {
    scene3d.flyToPoseMm(shots[0].fromPos, shots[0].fromTgt, flyMs);
  }

  document.getElementById('presentInspectCard')?.classList.add('hidden');
  renderPresentationPlaylistPop();
  updatePresentationCardStatic();
  updatePresentationMetricsUI(simEngine.getMetrics());
}

function stepPresentationTrack(delta = 1) {
  selectPresentationTrack(presState.trackIdx + delta, 1150);
}

function setPresentationCamMode(mode, silent = false) {
  const valid = ['free', 'tour', 'walk', 'follow'];
  const next = valid.includes(mode) ? mode : 'free';
  const prev = presState.camMode;
  presState.camMode = next;
  presState.tourElapsed = 0;
  presState.tourShotIdx = -1;
  presState.tourBlendFrom = null;
  presState.pausedAutoCamUntil = 0;
  presState.walkBobPhase = 0;

  if (prev === 'walk' && next !== 'walk') {
    exitFpsWalkMode();
  }

  document.querySelectorAll('#presCamModes [data-pres-cam]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.presCam === next);
  });

  const { prof } = getCachedPresentationTour(false);

  if (next === 'walk') {
    enterFpsWalkMode(prof);
    if (!silent) hint(t('pres_walk_hint'));
  } else if (next === 'follow') {
    if (!presState.followPartId) {
      const veh = simEngine.agvs?.[0]?.part || simEngine.operators?.[0]?.part || null;
      if (veh) presState.followPartId = veh.id;
    }
    if (!silent) hint(t('pres_follow_hint'));
  } else if (next === 'tour') {
    const curPose = scene3d.getCameraPoseMm();
    presState.tourBlendFrom = { pos: { ...curPose.camPos }, tgt: { ...curPose.camTarget }, t: 0 };
    hint(null);
  } else {
    hint(null);
  }
  syncPresentationAnimLoop();
}

function smootherStep01(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function stopPresentationAnimLoop() {
  if (presState.rafId) {
    cancelAnimationFrame(presState.rafId);
    presState.rafId = null;
  }
  presState.smoothDt = 0;
  scene3d.setPreRenderHook(null);
}

function tickPresentationCamera(rawDt, now) {
  if (workspaceMode !== 'present') return;
  const clamped = Math.min(0.035, Math.max(0.001, rawDt));
  // Lọc mượt dt theo hàm mũ giúp quỹ đạo camera lướt đều, loại bỏ cảm giác giật khi GC
  presState.smoothDt = presState.smoothDt ? (presState.smoothDt * 0.72 + clamped * 0.28) : clamped;
  const dt = presState.smoothDt;

  // Auto-Next Playlist Kiosk Mode: tự bay sang chuyền tiếp theo chậm rãi sau 28 giây
  if (presState.autoNext && presState.tracks.length > 1) {
    presState.autoNextTimer += dt;
    if (presState.autoNextTimer >= 28.0) {
      presState.autoNextTimer = 0;
      stepPresentationTrack(1);
    }
  }

  if (presState.camMode === 'walk' && scene3d.mode === 'three' && scene3d.camera && presState.walkPosM) {
    presState.walkIdleClock += dt;
    let moveX = 0, moveZ = 0;
    const fwdX = -Math.sin(presState.walkYaw);
    const fwdZ = -Math.cos(presState.walkYaw);
    const rightX = Math.cos(presState.walkYaw);
    const rightZ = -Math.sin(presState.walkYaw);
    if (presState.walkKeys.has('w') || presState.walkKeys.has('arrowup')) { moveX += fwdX; moveZ += fwdZ; }
    if (presState.walkKeys.has('s') || presState.walkKeys.has('arrowdown')) { moveX -= fwdX; moveZ -= fwdZ; }
    if (presState.walkKeys.has('d') || presState.walkKeys.has('arrowright')) { moveX += rightX; moveZ += rightZ; }
    if (presState.walkKeys.has('a') || presState.walkKeys.has('arrowleft')) { moveX -= rightX; moveZ -= rightZ; }

    const mLen = Math.hypot(moveX, moveZ);
    let moved = false;
    if (mLen > 1e-4) {
      const sprinting = presState.walkKeys.has('shift');
      const pace = sprinting ? 7.80 : 4.20;
      const totalDist = pace * dt;
      const nSub = Math.max(1, Math.ceil(totalDist / 0.18));
      const subDist = totalDist / nSub;
      const dirX = moveX / mLen;
      const dirZ = moveZ / mLen;
      const col = presState.walkColliders || scene3d.getWalkColliders(0.28);
      const walkLvId = store.activeLevelId || 'lv-1';
      const curWalkElevM = Number.isFinite(presState.walkElevM)
        ? presState.walkElevM
        : (store.getLevelElevationMm?.(walkLvId) || 0) * MM;
      const canStepTo = (nx, nz) => {
        const sp = resolveWalkStairPose(nx, nz, walkLvId, curWalkElevM);
        if (sp) return !isWalkPointBlocked(nx, nz, col, sp.elevM);
        const lp = findRaisedLandingSlabAtM(nx, nz, walkLvId, curWalkElevM, 0.22);
        if (lp) return !isWalkPointBlocked(nx, nz, col, lp.elevM);
        return isWalkPointOnLevelSlab(nx, nz, walkLvId, 0.22, curWalkElevM) && !isWalkPointBlocked(nx, nz, col, curWalkElevM);
      };

      for (let si = 0; si < nSub; si++) {
        const cx = presState.walkPosM.x;
        const cz = presState.walkPosM.z;
        const stepX = dirX * subDist;
        const stepZ = dirZ * subDist;
        if (canStepTo(cx + stepX, cz + stepZ)) {
          presState.walkPosM.x = cx + stepX;
          presState.walkPosM.z = cz + stepZ;
          moved = true;
        } else if (Math.abs(stepX) > 1e-5 && canStepTo(cx + stepX, cz)) {
          presState.walkPosM.x = cx + stepX;
          moved = true;
        } else if (Math.abs(stepZ) > 1e-5 && canStepTo(cx, cz + stepZ)) {
          presState.walkPosM.z = cz + stepZ;
          moved = true;
        } else {
          // Trượt mượt theo góc lệch ±45 độ dọc vách tường hoặc mép máy xiên
          const c45 = 0.70710678;
          const d1x = (dirX * c45 - dirZ * c45) * subDist * 0.75;
          const d1z = (dirX * c45 + dirZ * c45) * subDist * 0.75;
          const d2x = (dirX * c45 + dirZ * c45) * subDist * 0.75;
          const d2z = (-dirX * c45 + dirZ * c45) * subDist * 0.75;
          if (canStepTo(cx + d1x, cz + d1z)) {
            presState.walkPosM.x = cx + d1x;
            presState.walkPosM.z = cz + d1z;
            moved = true;
          } else if (canStepTo(cx + d2x, cz + d2z)) {
            presState.walkPosM.x = cx + d2x;
            presState.walkPosM.z = cz + d2z;
            moved = true;
          } else {
            break;
          }
        }
      }
    }
    const targetMf = moved ? 1 : 0;
    presState.walkMoveFactor += (targetMf - presState.walkMoveFactor) * Math.min(1, dt * 7.5);
    if (moved) {
      presState.walkBobPhase += dt * (presState.walkKeys.has('shift') ? 8.4 : 6.2);
      const walkLvNow = store.activeLevelId || 'lv-1';
      const curElevAfter = Number.isFinite(presState.walkElevM) ? presState.walkElevM : (store.getLevelElevationMm?.(walkLvNow) || 0) * MM;
      const stairAfter = resolveWalkStairPose(presState.walkPosM.x, presState.walkPosM.z, walkLvNow, curElevAfter);
      const landingAfter = !stairAfter ? findRaisedLandingSlabAtM(presState.walkPosM.x, presState.walkPosM.z, walkLvNow, curElevAfter, 0.22) : null;
      if (stairAfter) presState.walkElevM = stairAfter.elevM;
      else if (landingAfter) presState.walkElevM = landingAfter.elevM;
      else presState.walkElevM = (store.getLevelElevationMm?.(walkLvNow) || 0) * MM;
      if (stairAfter?.destLvId && stairAfter.destLvId !== store.activeLevelId) {
        if (typeof store.setActiveLevel === 'function') {
          store.setActiveLevel(stairAfter.destLvId);
        } else {
          store.activeLevelId = stairAfter.destLvId;
        }
        syncGroundPlaneToActiveLevel();
        presState.walkColliders = scene3d.getWalkColliders(0.28);
        renderLevelsBar();
      }
    }
    applyFpsCameraPose();
    return;
  }

  const canDriveCam = !presState.userGrabbing && now >= presState.pausedAutoCamUntil && !scene3d._flyAnimId;
  if (!canDriveCam || scene3d.mode !== 'three' || !scene3d.camera || !scene3d.controls) return;

  if (presState.camMode === 'tour') {
    const { shots, totalDur } = getCachedPresentationTour(false);
    if (!shots.length) return;

    // Khi đang chuyển sang góc mới (tourBlendFrom), giữ cố định điểm đầu góc mới để quỹ đạo bay thẳng êm không bị uốn cong gây chóng mặt
    if (presState.tourBlendFrom) {
      presState.tourBlendFrom.t += dt / 2.4;
      const sIdx = Math.max(0, Math.min(shots.length - 1, presState.tourShotIdx >= 0 ? presState.tourShotIdx : 0));
      const sh = shots[sIdx];
      if (presState.tourBlendFrom.t >= 1) {
        presState.tourBlendFrom = null;
        scene3d.setCameraPoseFastMm(sh.fromPos, sh.fromTgt, now);
      } else {
        const bEase = smootherStep01(presState.tourBlendFrom.t);
        const desiredPos = lerpPt(presState.tourBlendFrom.pos, sh.fromPos, bEase);
        const desiredTgt = lerpPt(presState.tourBlendFrom.tgt, sh.fromTgt, bEase);
        scene3d.setCameraPoseFastMm(desiredPos, desiredTgt, now);
      }
      return;
    }

    const nextElapsed = presState.tourElapsed + dt;
    if (nextElapsed >= totalDur) {
      presState.tourElapsed = nextElapsed % totalDur;
      const curTr = presState.tracks[presState.trackIdx];
      const lineTracksCount = Math.max(1, presState.tracks.filter(tr => tr.key !== 'ALL').length || presState.tracks.length);
      const autoStopped = cinemaRecorder?.notifyTourCycleComplete?.({
        trackKey: curTr?.key,
        trackIdx: presState.trackIdx,
        tracksCount: presState.tracks.length,
        lineTracksCount
      });
      if (!autoStopped && cinemaRecorder?.getState?.().state === 'recording' && cinemaRecorder?.getState?.().config?.scope === 'all_lines_tour' && presState.tracks.length > 1) {
        stepPresentationTrack(1);
        return;
      }
    } else {
      presState.tourElapsed = nextElapsed;
    }
    let acc = 0;
    let sIdx = 0;
    let localT = 0;
    for (let i = 0; i < shots.length; i++) {
      if (presState.tourElapsed < acc + shots[i].dur || i === shots.length - 1) {
        sIdx = i;
        localT = Math.max(0, Math.min(1, (presState.tourElapsed - acc) / shots[i].dur));
        break;
      }
      acc += shots[i].dur;
    }

    if (presState.tourShotIdx !== sIdx) {
      if (presState.tourShotIdx >= 0) {
        const curPose = scene3d.getCameraPoseMm();
        const nextStart = shots[sIdx].fromPos;
        const seamDistMm = Math.hypot(
          (curPose.camPos.x || 0) - (nextStart.x || 0),
          (curPose.camPos.y || 0) - (nextStart.y || 0),
          (curPose.camPos.z || 0) - (nextStart.z || 0)
        );
        presState.tourShotIdx = sIdx;
        if (seamDistMm >= 120) {
          presState.tourBlendFrom = { pos: { ...curPose.camPos }, tgt: { ...curPose.camTarget }, t: 0 };
          presState.tourElapsed = acc; // Neo tại đầu shot mới chờ pha blend hoàn tất
          return;
        }
      } else {
        presState.tourShotIdx = sIdx;
      }
    }

    const sh = shots[sIdx];
    const u = smootherStep01(localT);
    const desiredPos = lerpPt(sh.fromPos, sh.toPos, u);
    const desiredTgt = lerpPt(sh.fromTgt, sh.toTgt, u);
    scene3d.setCameraPoseFastMm(desiredPos, desiredTgt, now);
  } else if (presState.camMode === 'follow' && presState.followPartId) {
    let tx = null, tz = null, ty = 1.0;
    const agv = simEngine.agvs?.find(a => a.part.id === presState.followPartId);
    const op = !agv ? simEngine.operators?.find(o => o.part.id === presState.followPartId) : null;
    if (agv?.curPosM) {
      tx = agv.curPosM.x; tz = agv.curPosM.z; ty = (Number(agv.curPosM.y) || 0) + 0.85;
    } else if (op?.curPos) {
      tx = op.curPos.x; tz = op.curPos.z; ty = (Number(op.curPos.y) || 0) + 1.15;
    } else {
      const pObj = store.getPart ? store.getPart(presState.followPartId) : (store.factory.parts || []).find(p => p.id === presState.followPartId);
      if (pObj) {
        const baseY = (store.getLevelElevationMm?.(pObj.levelId || 'lv-1') || 0) * MM;
        tx = pObj.x * MM; tz = pObj.y * MM; ty = baseY + (pObj.z || 0) * MM + 0.9;
      }
    }
    if (tx !== null && tz !== null) {
      const curT = scene3d.controls.target;
      const lerp = Math.min(1, dt * 2.2);
      const nx = curT.x + (tx - curT.x) * lerp;
      const ny = curT.y + (ty - curT.y) * lerp;
      const nz = curT.z + (tz - curT.z) * lerp;
      const dx = nx - curT.x, dy = ny - curT.y, dz = nz - curT.z;
      const nextPosMm = {
        x: (scene3d.camera.position.x + dx) * 1000,
        y: (scene3d.camera.position.z + dz) * 1000,
        z: (scene3d.camera.position.y + dy) * 1000
      };
      const nextTgtMm = { x: nx * 1000, y: nz * 1000, z: ny * 1000 };
      scene3d.setCameraPoseFastMm(nextPosMm, nextTgtMm, now);
    }
  }
}

function syncPresentationAnimLoop() {
  const needLoop = workspaceMode === 'present' && (
    presState.camMode === 'tour' ||
    presState.camMode === 'walk' ||
    presState.camMode === 'follow' ||
    presState.autoNext
  );
  if (!needLoop) {
    stopPresentationAnimLoop();
    return;
  }

  // Đăng ký preRenderHook để khi Mô phỏng đang chạy, camera Trình chiếu chạy gộp trong CÙNG 1 vòng vẽ duy nhất!
  scene3d.setPreRenderHook((dt, now) => {
    tickPresentationCamera(dt, now);
  });

  if (presState.rafId) return;
  presState.lastTs = performance.now();

  const step = (now) => {
    if (workspaceMode !== 'present') {
      stopPresentationAnimLoop();
      return;
    }
    const rawDt = (now - presState.lastTs) * 0.001;
    presState.lastTs = now;
    // Chỉ tự chạy khi vòng mô phỏng đang tạm dừng (khi mô phỏng chạy, preRenderHook của startSimLoop đã xử lý)
    if (!scene3d.isSimLoopActive()) {
      tickPresentationCamera(rawDt, now);
    }
    presState.rafId = requestAnimationFrame(step);
  };
  presState.rafId = requestAnimationFrame(step);
}

function openPresentationInspectCard(part, clientX, clientY) {
  const card = document.getElementById('presentInspectCard');
  const titleEl = document.getElementById('lblPresInspectName');
  const bodyEl = document.getElementById('presInspectBody');
  if (!card || !titleEl || !bodyEl || !part) return;

  titleEl.textContent = part.roofLabel || part.name || part.code || '—';
  const rows = [];
  if (part.stationCode) rows.push([t('code'), part.stationCode]);
  if (part.testCode) rows.push([t('code'), part.testCode]);
  if (part.flowLabel) rows.push([t('label'), part.flowLabel]);
  if (part.cycleTimeSec) rows.push([t('cycle'), `${part.cycleTimeSec}s`]);
  if (part.efficiencyPct !== undefined && part.efficiencyPct !== 100) rows.push([t('efficiency'), `${part.efficiencyPct}%`]);
  if (part.failRatePct) rows.push([t('fail_rate'), `${part.failRatePct}%`]);
  if (part.pitchSec) rows.push([t('pitch'), `${part.pitchSec} ${t('sec_per_slot')}`]);
  if (part.capacity) {
    const liveCnt = simEngine.containers?.get(part.id);
    rows.push([t('capacity'), liveCnt ? `${liveCnt.storedCount} / ${liveCnt.capacity}` : String(part.capacity)]);
  }
  const opObj = simEngine.operators?.find(o => o.part.id === part.id);
  if (opObj) rows.push([t('output'), `${opObj.opDone || 0} ${t('prod_pcs')}`]);
  const tsObj = simEngine.testStations?.get(part.id);
  if (tsObj) rows.push(['Test', `${tsObj.testedCount || 0} ${t('prod_pcs')}`]);
  rows.push([t('size'), `${fmtM(part.l)} × ${fmtM(part.w)} × ${fmtM(part.h)} m`]);

  bodyEl.innerHTML = rows.map(([k, v]) => `<div class="pic-row"><span>${_escRes(k)}</span><b>${_escRes(v)}</b></div>`).join('');
  card.classList.remove('hidden');
  popups.placeNearCursor(card, clientX, clientY, { fallbackW: 244, fallbackH: 150 });
}

function enterPresentationMode() {
  let closedPicker = false;
  if (store.floorPickerOpen) {
    store.floorPickerOpen = false;
    store._explodedLevels = false;
    store.explodeProgress = 0;
    hideFloorStackCallout();
    scene3d.setFloorPickerHover?.(null);
    closedPicker = true;
  }
  closeAllMenus();
  closeTrayContext();
  accPanel.classList.add('hidden');
  selToolbar.classList.add('hidden');
  document.getElementById('levelBar')?.classList.add('hidden');
  document.getElementById('levelContextPill')?.classList.add('hidden');
  document.getElementById('routingBoard')?.classList.add('hidden');
  document.getElementById('lineResourceBoard')?.classList.add('hidden');
  document.getElementById('dynamicIsland')?.classList.add('hidden');
  document.getElementById('leftRail')?.classList.add('hidden');
  setAnimatedVisibility(document.getElementById('presentDeck'), true, { durationMs: 220 });
  setAnimatedVisibility(document.getElementById('presentLineCard'), Boolean(presState.showCard), { durationMs: 220 });

  if (presState.savedCutaway === null) {
    presState.savedCutaway = store.cutawayWalls;
    presState.savedHideWalls = store.hideWalls;
    presState.savedActiveLevelId = store.activeLevelId;
    presState.savedLevelViewMode = store.levelViewMode;
  }
  let visChanged = false;
  if (!store.cutawayWalls) {
    store.cutawayWalls = true;
    visChanged = true;
  }
  if (!store.hideWalls) {
    store.hideWalls = true;
    visChanged = true;
  }
  syncWallVisibilityUI();
  if (closedPicker) {
    scene3d.onSpatialVisibilityChanged?.({ animate: false });
  }
  if (visChanged) store.emit('visibility');

  if (!simEngine.nodes.size && !simEngine.operators.length) {
    simEngine.rebuildNetwork();
  }
  buildPresentationPlaylist();
  scene3d.setPresentationVisualActive?.(true);
  syncFloatingLabelsUI();
  selectPresentationTrack(presState.tracks.length === 2 ? 1 : 0, 960);
  syncPresentationAnimLoop();
  bumpPresentationActivity();
}

function exitPresentationMode() {
  const recInfo = cinemaRecorder?.getState?.();
  const recSt = recInfo?.state;
  const recScope = recInfo?.config?.scope || 'free';
  if ((recSt === 'recording' || recSt === 'paused') && recScope !== 'free') {
    void cinemaRecorder.stop('exit_present');
  }
  stopPresentationAnimLoop();
  clearPresentationIdleTimer();
  exitFpsWalkMode();
  presState.walkColliders = null;
  presState.userGrabbing = false;
  presState.clickStart = null;
  presState.autoNext = false;
  presState.hoveringChrome = false;
  if (presState.camMode === 'walk') {
    presState.camMode = 'free';
    document.querySelectorAll('#presCamModes [data-pres-cam]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.presCam === 'free');
    });
  }
  document.getElementById('btnPresAutoNext')?.classList.remove('active');
  setAnimatedVisibility(document.getElementById('presentDeck'), false, { durationMs: 170 });
  setAnimatedVisibility(document.getElementById('presentLineCard'), false, { durationMs: 170 });
  document.getElementById('presentInspectCard')?.classList.add('hidden');
  document.getElementById('dynamicIsland')?.classList.remove('hidden');
  document.getElementById('leftRail')?.classList.remove('hidden');
  syncLevelContextPill();

  scene3d.setLineSpotlight(null, false);
  scene3d.setPresentationVisualActive?.(false);
  let visRestored = false;
  if (presState.savedCutaway !== null && store.cutawayWalls !== presState.savedCutaway) {
    store.cutawayWalls = presState.savedCutaway;
    visRestored = true;
  }
  if (presState.savedHideWalls !== undefined && presState.savedHideWalls !== null && store.hideWalls !== presState.savedHideWalls) {
    store.hideWalls = presState.savedHideWalls;
    visRestored = true;
  }
  if (presState.savedActiveLevelId && store.activeLevelId !== presState.savedActiveLevelId) {
    store.activeLevelId = presState.savedActiveLevelId;
    visRestored = true;
  }
  if (presState.savedLevelViewMode && store.levelViewMode !== presState.savedLevelViewMode) {
    store.levelViewMode = presState.savedLevelViewMode;
    visRestored = true;
  }
  presState.savedCutaway = null;
  presState.savedHideWalls = null;
  presState.savedActiveLevelId = null;
  presState.savedLevelViewMode = null;
  syncGroundPlaneToActiveLevel();
  syncWallVisibilityUI();
  if (visRestored) store.emit('visibility');
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch?.(() => {});
  }
  hint(null);
}

// Kéo chuột trái (hoặc phải) trực tiếp xoay góc nhìn công nhân FPS — KHÔNG cần giữ Ctrl!
window.addEventListener('pointermove', (e) => {
  if (workspaceMode !== 'present' || presState.camMode !== 'walk' || !presState.walkLookDrag) return;
  const dx = e.clientX - presState.walkLookDrag.lx;
  const dy = e.clientY - presState.walkLookDrag.ly;
  presState.walkLookDrag.lx = e.clientX;
  presState.walkLookDrag.ly = e.clientY;
  presState.walkYaw -= dx * 0.0038;
  presState.walkPitch = Math.max(-1.22, Math.min(0.96, presState.walkPitch - dy * 0.0032));
  applyFpsCameraPose();
});

window.addEventListener('blur', () => {
  presState.walkKeys.clear();
  presState.walkLookDrag = null;
});

// Click đọc thông số hoặc chọn đối tượng Follow trong Chế độ Trình chiếu
window.addEventListener('pointerup', (e) => {
  if (workspaceMode !== 'present') return;
  presState.userGrabbing = false;
  presState.walkLookDrag = null;
  const cs = presState.clickStart;
  presState.clickStart = null;
  if (!cs || e.target !== canvas) return;
  if (Math.hypot(e.clientX - cs.x, e.clientY - cs.y) > 5) return;

  const part = partAtPointer(e.clientX, e.clientY);
  if (!part) {
    document.getElementById('presentInspectCard')?.classList.add('hidden');
    return;
  }
  if (presState.camMode === 'follow') {
    presState.followPartId = part.id;
    toast(`🎯 ${part.roofLabel || part.name}`);
  }
  openPresentationInspectCard(part, e.clientX, e.clientY);
});

document.getElementById('btnClosePresInspect')?.addEventListener('click', () => {
  document.getElementById('presentInspectCard')?.classList.add('hidden');
});
document.getElementById('btnPresPrev')?.addEventListener('click', () => stepPresentationTrack(-1));
document.getElementById('btnPresNext')?.addEventListener('click', () => stepPresentationTrack(1));
document.getElementById('btnPresLineMenu')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = document.getElementById('presLinePop');
  if (!pop) return;
  const open = pop.classList.contains('hidden');
  closeAllMenus();
  if (open) {
    renderPresentationPlaylistPop();
    pop.classList.remove('hidden');
  }
});
document.getElementById('presLinePop')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pres-track]');
  if (!btn) return;
  e.stopPropagation();
  document.getElementById('presLinePop')?.classList.add('hidden');
  selectPresentationTrack(Number(btn.dataset.presTrack) || 0, 680);
});
document.getElementById('btnPresPlay')?.addEventListener('click', () => {
  if (simEngine.running) simEngine.pause();
  else simEngine.play();
});
document.getElementById('btnPresSpeed')?.addEventListener('click', () => {
  const steps = [1, 2, 4, 0.5];
  const cur = Number(simEngine.speed || 1);
  const idx = steps.findIndex(v => Math.abs(v - cur) < 0.05);
  const next = steps[(idx + 1) % steps.length];
  simEngine.setSpeed(next);
  updateSimBarUI(simEngine.getMetrics());
});
document.getElementById('presCamModes')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pres-cam]');
  if (!btn) return;
  setPresentationCamMode(btn.dataset.presCam);
});
document.getElementById('btnPresOptsMenu')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = document.getElementById('presOptsPop');
  if (!pop) return;
  const open = pop.classList.contains('hidden');
  closeAllMenus();
  if (open) {
    pop.classList.remove('hidden');
    e.currentTarget.classList.add('active');
    bumpPresentationActivity();
  }
});
document.getElementById('presOptsPop')?.addEventListener('click', (e) => {
  e.stopPropagation();
  bumpPresentationActivity();
});
document.getElementById('btnPresSolo')?.addEventListener('click', (e) => {
  presState.solo = !presState.solo;
  e.currentTarget.classList.toggle('active', presState.solo);
  const cur = presState.tracks[presState.trackIdx];
  const lineIdx = buildLineZonesIndex(store.factory.floorMarkings || [], store.factory.parts || []);
  scene3d.setLineSpotlight(cur?.key === 'ALL' ? null : cur?.key, presState.solo, lineIdx);
});
document.getElementById('btnPresLabels')?.addEventListener('click', () => {
  setFloatingLabelsEnabled(!showFloatingLabels);
});
document.getElementById('btnPresWalls')?.addEventListener('click', () => {
  store.hideWalls = !store.hideWalls;
  syncWallVisibilityUI();
  store.emit('visibility');
});
document.getElementById('btnPresAutoNext')?.addEventListener('click', (e) => {
  presState.autoNext = !presState.autoNext;
  presState.autoNextTimer = 0;
  e.currentTarget.classList.toggle('active', presState.autoNext);
  if (presState.autoNext && presState.camMode === 'free') {
    setPresentationCamMode('tour', true);
  }
  syncPresentationAnimLoop();
});
document.getElementById('btnPresToggleCard')?.addEventListener('click', (e) => {
  presState.showCard = !presState.showCard;
  document.getElementById('btnPresToggleCard')?.classList.toggle('active', presState.showCard);
  setAnimatedVisibility(document.getElementById('presentLineCard'), Boolean(presState.showCard), { durationMs: 180 });
});
document.getElementById('btnPresSnapshot')?.addEventListener('click', () => {
  const dataUrl = scene3d.captureHighResStudioPng?.(2560, 1440) || scene3d.captureScreenshotDataUrl();
  if (!dataUrl) return;
  const cur = presState.tracks[presState.trackIdx];
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `factory-${(cur?.code || 'view').toLowerCase()}-2k.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast(t('pres_saved_png'));
});
document.getElementById('btnPresFullscreen')?.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch?.(() => {});
  } else {
    document.exitFullscreen?.().catch?.(() => {});
  }
});
document.getElementById('btnPresRecord')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const stNow = cinemaRecorder?.getState?.()?.state;
  if (stNow === 'recording' || stNow === 'paused') {
    void cinemaRecorder?.stop?.('manual');
    return;
  }
  openCinemaRecorderPopover('present');
});
const cinemaRecPopEl = document.getElementById('cinemaRecordPop');
cinemaRecPopEl?.addEventListener('pointerdown', (e) => e.stopPropagation());
cinemaRecPopEl?.addEventListener('mousedown', (e) => e.stopPropagation());
cinemaRecPopEl?.addEventListener('click', (e) => e.stopPropagation());

async function startCinemaRecordingWithUiConfig() {
  if (!cinemaRecorder) return;
  const caps = CinemaRecorder.detectCapabilities();
  if (!caps.supported) {
    toast(t('rec_unsupported'), true, true);
    return;
  }
  const resolution = document.getElementById('selRecRes')?.value || '1080p';
  const fps = Number(document.getElementById('selRecFps')?.value || 60);
  const formatPref = document.getElementById('selRecFormat')?.value || 'auto';
  const scope = document.getElementById('selRecScope')?.value || 'free';
  const overlayKpi = Boolean(document.getElementById('chkRecOverlayKpi')?.checked);

  document.getElementById('cinemaRecordPop')?.classList.add('hidden');
  if (scope === 'single_tour' || scope === 'all_lines_tour') {
    if (workspaceMode !== 'present') setWorkspaceMode('present');
    if (presState.camMode !== 'tour') setPresentationCamMode('tour', true);
    if (!simEngine.running) simEngine.play();
  }

  const res = await cinemaRecorder.start({ resolution, fps, formatPref, scope, overlayKpi });
  if (!res?.ok) {
    toast(
      res?.reason === 'unsupported' ? t('rec_unsupported') : `${t('rec_error')}: ${res?.error || res?.reason || ''}`,
      true,
      true
    );
  }
}

document.getElementById('btnRecStartNow')?.addEventListener('click', () => {
  void startCinemaRecordingWithUiConfig();
});
document.getElementById('btnRecPauseResume')?.addEventListener('click', () => {
  const stNow = cinemaRecorder?.getState?.()?.state;
  if (stNow === 'recording') cinemaRecorder.pause();
  else if (stNow === 'paused') void cinemaRecorder.resume();
});
document.getElementById('btnRecStopNow')?.addEventListener('click', () => {
  void cinemaRecorder?.stop?.('manual');
});
window.addEventListener('keydown', (e) => {
  if (popups.isPromptOpen?.()) return;
  if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R')) {
    const tag = String(document.activeElement?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    const stNow = cinemaRecorder?.getState?.()?.state;
    if (stNow === 'recording' || stNow === 'paused') {
      void cinemaRecorder?.stop?.('shortcut');
    } else {
      void startCinemaRecordingWithUiConfig();
    }
  }
});
document.getElementById('btnPresExit')?.addEventListener('click', () => {
  setWorkspaceMode(store.isViewOnlyShareLocked() ? 'sim' : 'furnish');
});

// ==================== WAVE 35: HỆ THỐNG CHIA SẺ ĐA THIẾT BỊ QUA MÃ CHỮ-SỐ & GÓI .FCAD ====================
const modalShareEl = document.getElementById('modalShareProject');
const inpSharePublishCodeEl = document.getElementById('inpSharePublishCode');
const inpShareJoinCodeEl = document.getElementById('inpShareJoinCode');
const shareModalStatusEl = document.getElementById('shareModalStatus');
const shareResultBoxEl = document.getElementById('shareResultBox');
let _selectedSharePerm = 'view_only';
let _shareBusy = false;

if (modalShareEl) {
  popups.register('shareModal', modalShareEl, {
    isModalBackdrop: true,
    dragTargetEl: modalShareEl.querySelector('.gmodal') || modalShareEl,
    ignoreOutsideSelectors: ['#btnIslandShare', '#btnMenuShare']
  });
}

function stripShareQueryFromUrl() {
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has('share')) {
      u.searchParams.delete('share');
      window.history.replaceState(null, '', `${u.pathname}${u.search}${u.hash}`);
    }
  } catch (_) {}
}

function setShareQueryInUrl(code) {
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete('showcase');
    u.searchParams.set('share', code);
    window.history.replaceState(null, '', `${u.pathname}${u.search}`);
  } catch (_) {}
}

function setShareModalStatus(msg, kind = 'info') {
  if (!shareModalStatusEl) return;
  if (!msg) {
    shareModalStatusEl.textContent = '';
    shareModalStatusEl.classList.add('hidden');
    shareModalStatusEl.classList.remove('err', 'ok');
    return;
  }
  shareModalStatusEl.textContent = msg;
  shareModalStatusEl.classList.remove('hidden', 'err', 'ok');
  if (kind === 'err') shareModalStatusEl.classList.add('err');
  else if (kind === 'ok') shareModalStatusEl.classList.add('ok');
}

function selectSharePermission(mode) {
  _selectedSharePerm = mode === 'allow_clone' ? 'allow_clone' : 'view_only';
  document.querySelectorAll('#sharePermGrid [data-share-perm]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.sharePerm === _selectedSharePerm);
  });
}

function syncSharePublishCodeState() {
  if (!inpSharePublishCodeEl) return;
  const code = normalizeShareCode(inpSharePublishCodeEl.value);
  const rec = code ? getSavedShareRecord(code) : null;
  const ctaLbl = document.getElementById('lblSharePublishCta');
  if (ctaLbl) {
    ctaLbl.textContent = rec ? t('share_update_cta') : t('share_publish_cta');
  }
  if (rec && shareResultBoxEl) {
    shareResultBoxEl.classList.remove('hidden');
    const bigEl = document.getElementById('lblShareActiveCode');
    const urlEl = document.getElementById('inpShareDirectUrl');
    if (bigEl) bigEl.textContent = rec.code;
    if (urlEl) urlEl.value = buildShareUrl(rec.code);
  } else if (shareResultBoxEl) {
    shareResultBoxEl.classList.add('hidden');
  }
}

function renderOwnedShareChips() {
  const wrap = document.getElementById('shareOwnedWrap');
  const box = document.getElementById('shareOwnedChips');
  if (!wrap || !box) return;
  const list = listSavedShareRecords();
  box.innerHTML = '';
  if (!list.length) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  for (const rec of list.slice(0, 8)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'share-owned-chip';
    btn.textContent = rec.code;
    btn.title = `${rec.title || rec.code} (${rec.mode === 'allow_clone' ? t('share_perm_clone') : t('share_perm_view')})`;
    btn.addEventListener('click', () => {
      if (inpSharePublishCodeEl) inpSharePublishCodeEl.value = rec.code;
      selectSharePermission(rec.mode);
      setShareModalStatus('');
      syncSharePublishCodeState();
    });
    box.appendChild(btn);
  }
}

function switchShareModalTab(tab) {
  const forceJoin = store.isViewOnlyShareLocked();
  const activeTabName = (forceJoin || tab === 'join') ? 'join' : 'publish';
  document.getElementById('btnShareTabPublish')?.classList.toggle('active', activeTabName === 'publish');
  document.getElementById('btnShareTabJoin')?.classList.toggle('active', activeTabName === 'join');
  document.getElementById('paneSharePublish')?.classList.toggle('hidden', activeTabName !== 'publish');
  document.getElementById('paneShareJoin')?.classList.toggle('hidden', activeTabName !== 'join');
  setShareModalStatus('');
  if (activeTabName === 'join') {
    requestAnimationFrame(() => inpShareJoinCodeEl?.focus());
  } else {
    renderOwnedShareChips();
    syncSharePublishCodeState();
    requestAnimationFrame(() => inpSharePublishCodeEl?.focus());
  }
}

function openShareModal(preferredTab = 'publish') {
  closeAllMenus();
  if (!modalShareEl) return;
  if (inpSharePublishCodeEl && !normalizeShareCode(inpSharePublishCodeEl.value)) {
    const owned = listSavedShareRecords();
    inpSharePublishCodeEl.value = owned[0]?.code || generateRandomShareCode();
    if (owned[0]?.mode) selectSharePermission(owned[0].mode);
  }
  modalShareEl.classList.remove('hidden');
  switchShareModalTab(preferredTab);
}

async function copyTextSafe(txt) {
  const val = String(txt || '');
  if (!val) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(val);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}

async function handlePublishShareCode() {
  if (_shareBusy || !guardNotViewOnlyShare()) return;
  const rawCode = inpSharePublishCodeEl?.value || '';
  const code = normalizeShareCode(rawCode);
  if (!code || !isValidShareCode(code)) {
    setShareModalStatus(t('share_err_invalid_code'), 'err');
    inpSharePublishCodeEl?.focus();
    return;
  }
  if (inpSharePublishCodeEl) inpSharePublishCodeEl.value = code;

  _shareBusy = true;
  setShareModalStatus(t('share_publishing'), 'info');
  try {
    const customAssets = await collectReferencedCustomAssets(store.factory);
    const packed = await packShareBundle(store.factory, customAssets, { compress: true });
    if (!packed.ok || !packed.bytes) {
      setShareModalStatus(packed.error || t('proj_invalid_json'), 'err');
      return;
    }
    const pub = await publishShareBundle({
      code,
      mode: _selectedSharePerm,
      title: store.factory?.meta?.name || 'Factory Layout',
      bundleBytes: packed.bytes
    });
    if (!pub.ok) {
      if (pub.error === 'CODE_TAKEN' || pub.status === 409) {
        setShareModalStatus(t('share_err_code_taken', { code }), 'err');
      } else if (pub.error === 'PAYLOAD_TOO_LARGE' || pub.status === 413) {
        setShareModalStatus(t('share_err_too_large'), 'err');
      } else if (pub.error === 'INVALID_CODE') {
        setShareModalStatus(t('share_err_invalid_code'), 'err');
      } else {
        setShareModalStatus(t('share_err_network'), 'err');
      }
      return;
    }

    renderOwnedShareChips();
    syncSharePublishCodeState();
    const okMsg = pub.updated
      ? t('share_updated_ok', { code: pub.code })
      : t('share_published_ok', { code: pub.code });
    setShareModalStatus(okMsg, 'ok');
    toast(okMsg);
  } finally {
    _shareBusy = false;
  }
}

async function openSharedCodeSession(rawCode, { fromUrl = false } = {}) {
  const code = normalizeShareCode(rawCode);
  if (!code) {
    setShareModalStatus(t('share_err_invalid_code'), 'err');
    if (fromUrl) toast(t('share_err_invalid_code'), true);
    return false;
  }
  if (_shareBusy) return false;
  _shareBusy = true;
  setShareModalStatus(t('share_loading_code', { code }), 'info');
  if (fromUrl) toast(t('share_loading_code', { code }));

  try {
    await store.capturePreShareBackup();
    const res = await fetchShareBundle(code);
    if (!res.ok || !res.project) {
      const errMsg = (res.error === 'NOT_FOUND' || res.status === 404)
        ? t('share_err_not_found', { code })
        : t('share_err_network');
      setShareModalStatus(errMsg, 'err');
      toast(errMsg, true, true);
      if (fromUrl) stripShareQueryFromUrl();
      return false;
    }

    if (simEngine.running) simEngine.pause();
    const nextEphIds = new Set([
      ...(res.customParts || []).map(cp => String(cp?.part?.id || cp?.id || '').trim()).filter(Boolean),
      ...(res.glbs || []).map(g => String(g?.id || '').trim()).filter(Boolean)
    ]);
    evictCustomPartGpuCaches([..._activeEphemeralCustomIds, ...getEphemeralSharedPartIds(), ...nextEphIds]);
    _activeEphemeralCustomIds.clear();
    for (const id of nextEphIds) _activeEphemeralCustomIds.add(id);
    registerEphemeralSharedAssets(res.customParts || [], res.glbs || []);
    await loadLibrary(store);

    store.enterEphemeralShareSession(res.project, {
      code: res.code || code,
      mode: res.mode,
      title: res.title || res.project.meta?.name || code,
      updatedAt: res.updatedAt
    });
    setShareQueryInUrl(res.code || code);

    simEngine.setActiveLines('ALL');
    simEngine.reset();
    refreshSimLineOptions();
    syncGroundPlaneToActiveLevel();
    setWorkspaceMode(res.mode === 'view_only' ? 'present' : 'sim');
    scene3d.frameVisibleOrSelected(false, false);

    modalShareEl?.classList.add('hidden');
    setShareModalStatus('');
    toast(
      t(res.mode === 'allow_clone' ? 'share_opened_clone' : 'share_opened_view', {
        code: res.code || code
      })
    );
    return true;
  } finally {
    _shareBusy = false;
  }
}

function confirmStudioNonBlocking({ title, okText, cancelText, anchorEl }) {
  return new Promise((resolve) => {
    document.getElementById('studioShareConfirm')?.remove();
    const box = document.createElement('div');
    box.id = 'studioShareConfirm';
    box.className = 'studio-inline-prompt';
    box.innerHTML = `
      <div class="sip-head"><span class="sip-title"></span><button type="button" class="sip-close" aria-label="Close">×</button></div>
      <div class="sip-actions">
        <button type="button" class="sip-btn sip-cancel"></button>
        <button type="button" class="sip-btn primary sip-ok"></button>
      </div>
    `;
    box.querySelector('.sip-title').textContent = String(title || '');
    box.querySelector('.sip-cancel').textContent = String(cancelText || 'Cancel');
    box.querySelector('.sip-ok').textContent = String(okText || 'OK');
    document.body.appendChild(box);

    const r = anchorEl?.getBoundingClientRect?.();
    const left = r ? Math.max(16, Math.min(window.innerWidth - 356, Math.round(r.left))) : Math.round((window.innerWidth - 340) * 0.5);
    const top = r ? Math.max(16, Math.round(r.bottom + 8)) : 110;
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;

    let done = false;
    const finish = (ans) => {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey, true);
      box.remove();
      resolve(ans);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      else if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
    };
    window.addEventListener('keydown', onKey, true);
    box.querySelector('.sip-close').addEventListener('click', () => finish(false));
    box.querySelector('.sip-cancel').addEventListener('click', () => finish(false));
    box.querySelector('.sip-ok').addEventListener('click', () => finish(true));
  });
}

async function handleCloneSharedToLocal() {
  const sess = store.ephemeralShareSession;
  if (!sess || sess.mode !== 'allow_clone') {
    toast(t('share_locked_toast'), true);
    return;
  }
  if (store._preShareHadSavedLocal) {
    const ok = await confirmStudioNonBlocking({
      title: t('share_clone_confirm', { code: sess.code }),
      okText: t('btn_confirm_ok'),
      cancelText: t('btn_cancel'),
      anchorEl: document.getElementById('btnShareCloneLocal')
    });
    if (!ok) return;
  }
  await persistEphemeralSharedAssetsToIdb();
  _activeEphemeralCustomIds.clear();
  await loadLibrary(store);
  store.commitEphemeralShareToLocal();
  stripShareQueryFromUrl();
  syncShareSessionUI();
  setWorkspaceMode('furnish');
  toast(t('share_cloned_ok'));
}

async function handleExitSharedSession() {
  if (!store.ephemeralShareSession) return;
  if (simEngine.running) simEngine.pause();
  const evictedIds = new Set([..._activeEphemeralCustomIds, ...getEphemeralSharedPartIds()]);
  _activeEphemeralCustomIds.clear();
  clearEphemeralSharedAssets();
  evictCustomPartGpuCaches(evictedIds);
  await loadLibrary(store);
  store.exitEphemeralShareSession();
  stripShareQueryFromUrl();
  syncShareSessionUI();
  simEngine.setActiveLines('ALL');
  simEngine.reset();
  refreshSimLineOptions();
  syncGroundPlaneToActiveLevel();
  setWorkspaceMode('furnish');
  scene3d.frameVisibleOrSelected(false, false);
  toast(t('share_exited_ok'));
}

async function handleExportFcad() {
  if (!guardNotViewOnlyShare()) return;
  const customAssets = await collectReferencedCustomAssets(store.factory);
  const packed = await packShareBundle(store.factory, customAssets, { compress: true });
  if (!packed.ok || !packed.bytes) {
    toast(packed.error || t('proj_invalid_json'), true);
    return;
  }
  downloadFcadBundle(packed.bytes, store.factory?.meta?.name || 'factory_layout');
  toast(t('share_fcad_saved'));
}

async function openFcadFile(file) {
  if (!file || !guardNotViewOnlyShare()) return;
  const unpacked = await unpackShareBundle(file);
  if (!unpacked.ok || !unpacked.project) {
    toast(t('proj_invalid_json'), true, true);
    return;
  }
  if (simEngine.running) simEngine.pause();
  const wasEphemeral = Boolean(store.ephemeralShareSession);
  const incomingIds = (unpacked.customParts || []).map(cp => String(cp?.id || '').trim()).filter(Boolean);
  const evictedIds = new Set([..._activeEphemeralCustomIds, ...getEphemeralSharedPartIds(), ...incomingIds]);
  if (wasEphemeral) {
    _activeEphemeralCustomIds.clear();
    clearEphemeralSharedAssets();
    store.ephemeralShareSession = null;
    store._preShareLocalProjectBackup = null;
    store._preShareHadSavedLocal = false;
    stripShareQueryFromUrl();
  }
  evictCustomPartGpuCaches(evictedIds);
  const glbMap = new Map((unpacked.glbs || []).map(g => [String(g.id), g.bytes]));
  for (const cp of (unpacked.customParts || [])) {
    if (!cp || !cp.id) continue;
    await saveCustomPartIdb(cp, glbMap.get(String(cp.id)) || null, cp.thumbDataUrl || cp.thumbUrl || cp.thumb || null);
  }
  if (wasEphemeral || (unpacked.customParts || []).length > 0) {
    await loadLibrary(store);
  }
  store.loadProject(unpacked.project);
  syncShareSessionUI();
  simEngine.setActiveLines('ALL');
  simEngine.reset();
  refreshSimLineOptions();
  syncGroundPlaneToActiveLevel();
  scene3d.frameVisibleOrSelected(false, false);
  modalShareEl?.classList.add('hidden');
  toast(`${t('share_fcad_loaded')}: "${unpacked.project.meta?.name || file.name}"`);
}

store.subscribe((topic) => {
  if (topic === 'shareSession') syncShareSessionUI();
});

document.getElementById('btnIslandShare')?.addEventListener('click', (e) => {
  e.stopPropagation();
  openShareModal(store.isViewOnlyShareLocked() ? 'join' : 'publish');
});
document.getElementById('btnMenuShare')?.addEventListener('click', () => {
  openShareModal(store.isViewOnlyShareLocked() ? 'join' : 'publish');
});
document.getElementById('btnCloseShareModal')?.addEventListener('click', () => {
  modalShareEl?.classList.add('hidden');
});
document.getElementById('btnShareTabPublish')?.addEventListener('click', () => switchShareModalTab('publish'));
document.getElementById('btnShareTabJoin')?.addEventListener('click', () => switchShareModalTab('join'));
document.getElementById('btnShareRandomCode')?.addEventListener('click', () => {
  if (inpSharePublishCodeEl) {
    inpSharePublishCodeEl.value = generateRandomShareCode();
    setShareModalStatus('');
    syncSharePublishCodeState();
    inpSharePublishCodeEl.focus();
  }
});
inpSharePublishCodeEl?.addEventListener('input', () => {
  setShareModalStatus('');
  syncSharePublishCodeState();
});
inpSharePublishCodeEl?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void handlePublishShareCode();
  }
});
document.querySelectorAll('#sharePermGrid [data-share-perm]').forEach(btn => {
  btn.addEventListener('click', () => selectSharePermission(btn.dataset.sharePerm));
});
document.getElementById('btnSharePublishNow')?.addEventListener('click', () => {
  void handlePublishShareCode();
});
document.getElementById('btnShareCopyCode')?.addEventListener('click', async () => {
  const code = normalizeShareCode(document.getElementById('lblShareActiveCode')?.textContent || inpSharePublishCodeEl?.value || '');
  if (!code) return;
  await copyTextSafe(code);
  toast(t('share_copied_code', { code }));
});
document.getElementById('btnShareCopyLink')?.addEventListener('click', async () => {
  const code = normalizeShareCode(document.getElementById('lblShareActiveCode')?.textContent || inpSharePublishCodeEl?.value || '');
  if (!code) return;
  const link = buildShareUrl(code);
  await copyTextSafe(link);
  toast(t('share_copied_link'));
});
document.getElementById('btnShareRevokeCode')?.addEventListener('click', async () => {
  const code = normalizeShareCode(document.getElementById('lblShareActiveCode')?.textContent || inpSharePublishCodeEl?.value || '');
  if (!code || _shareBusy) return;
  _shareBusy = true;
  try {
    const del = await deleteShareCode(code);
    if (del.ok) {
      renderOwnedShareChips();
      syncSharePublishCodeState();
      setShareModalStatus(t('share_revoked_ok', { code }), 'ok');
      toast(t('share_revoked_ok', { code }));
    } else {
      setShareModalStatus(t('share_err_network'), 'err');
    }
  } finally {
    _shareBusy = false;
  }
});
document.getElementById('btnShareJoinNow')?.addEventListener('click', () => {
  void openSharedCodeSession(inpShareJoinCodeEl?.value || '');
});
inpShareJoinCodeEl?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    void openSharedCodeSession(inpShareJoinCodeEl.value || '');
  }
});
document.getElementById('btnShareExportFcad')?.addEventListener('click', () => {
  void handleExportFcad();
});
document.getElementById('btnShareImportFcad')?.addEventListener('click', () => {
  if (!guardNotViewOnlyShare()) return;
  document.getElementById('inpFcadFile')?.click();
});
document.getElementById('inpFcadFile')?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) void openFcadFile(file);
  e.target.value = '';
});
document.getElementById('btnShareCloneLocal')?.addEventListener('click', () => {
  void handleCloneSharedToLocal();
});
document.getElementById('btnShareExitSession')?.addEventListener('click', () => {
  void handleExitSharedSession();
});

onLangChange(() => {
  window.__refreshLayoutDropdowns?.();
  syncGraphicsQualityUI();
  syncProductVisualStyleUI();
  syncSelExpandBtnText();
  syncShareSessionUI();
  syncSharePublishCodeState();
  renderOwnedShareChips();
  initNewProjectModal();
  renderStats();
  renderLevelsBar();
  renderViewChips();
  renderTray();
  setTrayCollapsed(trayCollapsed);
  syncBuildBarVisibility();
  refreshSimLineOptions();
  updateSimBarUI(simEngine.getMetrics(), true);
  renderRoutingBoard();
  const moreBtn = document.getElementById('btnSimMoreKpi');
  if (moreBtn) {
    const exp = document.getElementById('simBar')?.classList.contains('expanded');
    const sp = moreBtn.querySelector('span');
    if (sp) sp.textContent = exp ? t('less') : t('more');
  }
  if (workspaceMode === 'present') {
    buildPresentationPlaylist();
    updatePresentationCardStatic();
    updatePresentationMetricsUI(simEngine.getMetrics());
  }
  if (lineResBoardEl && !lineResBoardEl.classList.contains('hidden')) {
    renderLineResourceBoard();
  }
  if (accPanel && !accPanel.classList.contains('hidden')) {
    const sel = store.getSelectedParts();
    if (sel.length === 1) renderAccPanel(sel[0]);
  }
  scene3d.rebuildScene?.();
  updateSelToolbar();
  requestAnimationFrame(updateModeSliderThumb);
  requestAnimationFrame(updateStudioSliderThumb);
});

applyDomI18n();
applyAppTheme(getAppTheme(), false, false);
syncGraphicsQualityUI();
renderTray();
renderStats();
renderLevelsBar();
renderViewChips();
refreshSimLineOptions();
requestAnimationFrame(updateModeSliderThumb);
requestAnimationFrame(updateStudioSliderThumb);
loadLibrary(store);
const _wantShowcase = (() => {
  try { return new URLSearchParams(window.location.search).get('showcase') === '1'; } catch (_) { return false; }
})();
const _initialShareCode = (() => {
  try { return normalizeShareCode(new URLSearchParams(window.location.search).get('share') || ''); } catch (_) { return ''; }
})();
Promise.all([
  loadAssetContracts(store),
  (!_wantShowcase && !_initialShareCode) ? store.restoreAutosaveFromIdb() : Promise.resolve(false)
]).then(async ([assets, initialRestoredIdb]) => {
  let restoredIdb = initialRestoredIdb;
  if (_initialShareCode) {
    const opened = await openSharedCodeSession(_initialShareCode, { fromUrl: true });
    if (opened) return;
    if (!_wantShowcase) {
      restoredIdb = await store.restoreAutosaveFromIdb();
    }
  }
  const hasSavedProject = store.hasLocalStorageProject() || Boolean(restoredIdb);
  if ((_wantShowcase || !hasSavedProject) && assets && assets.length) {
    store.newProjectFromTemplate('ems-3floor-megafactory');
    simEngine.setActiveLines('ALL');
    simEngine.reset();
    syncGroundPlaneToActiveLevel();
    scene3d.frameVisibleOrSelected(false, false);
  } else if (restoredIdb) {
    simEngine.setActiveLines('ALL');
    simEngine.reset();
    refreshSimLineOptions();
    syncGroundPlaneToActiveLevel();
    scene3d.frameVisibleOrSelected(false, false);
    toast(t('proj_autosaved_restored'));
  }
});

// ==================== WAVE 48: 2D BLUEPRINT FLOOR UNDERLAY CONTROLLER ====================
const underlayPanelEl = document.getElementById('underlayPanel');
const selUlFloorEl = document.getElementById('selUlFloor');
const lblUlDimsEl = document.getElementById('lblUlDims');
const ulPanePngEl = document.getElementById('ulPanePng');
const ulPaneDxfEl = document.getElementById('ulPaneDxf');
const ulPaneDwgEl = document.getElementById('ulPaneDwg');
const ulDxfLayersBoxEl = document.getElementById('ulDxfLayersBox');
const ulDwgNoticeEl = document.getElementById('ulDwgNotice');
const ulEmptyStateEl = document.getElementById('ulEmptyState');
const ulControlsBoxEl = document.getElementById('ulControlsBox');
const inpUlImgEl = document.getElementById('inpUlImg');
const inpUlDxfEl = document.getElementById('inpUlDxf');
const inpUlDwgEl = document.getElementById('inpUlDwg');
const selUlDxfUnitEl = document.getElementById('selUlDxfUnit');
const rngUlOpacityEl = document.getElementById('rngUlOpacity');
const lblUlOpacityEl = document.getElementById('lblUlOpacity');

let _ulActiveTab = 'png';
let _ulSelectedLevelId = null;
let _ulDefaultInvertCad = false;
let _ulDefaultKnockout = false;
let _ulOpacitySaveTimer = null;

function _getUlLevelId() {
  const levels = store.factory?.levels || [];
  if (_ulSelectedLevelId && levels.some(l => l.id === _ulSelectedLevelId)) {
    return _ulSelectedLevelId;
  }
  _ulSelectedLevelId = store.activeLevelId || levels[0]?.id || 'lv-1';
  return _ulSelectedLevelId;
}

function _computeUlDefaultCenterAndWidthMm(levelId) {
  const slabs = (store.factory?.slabs || []).filter(s => (s.levelId || 'lv-1') === levelId);
  if (slabs.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of slabs) {
      minX = Math.min(minX, Number(s.x) || 0);
      maxX = Math.max(maxX, (Number(s.x) || 0) + (Number(s.w) || 0));
      minY = Math.min(minY, Number(s.y) || 0);
      maxY = Math.max(maxY, (Number(s.y) || 0) + (Number(s.d) || 0));
    }
    if (Number.isFinite(minX) && maxX > minX) {
      return {
        x: Math.round((minX + maxX) * 0.5),
        y: Math.round((minY + maxY) * 0.5),
        widthMm: Math.max(12000, Math.min(60000, Math.round(maxX - minX)))
      };
    }
  }
  const tgt = scene3d.controls?.target;
  return {
    x: tgt ? Math.round(tgt.x * 1000) : 0,
    y: tgt ? Math.round(tgt.z * 1000) : 0,
    widthMm: 36000
  };
}

function syncUnderlaysTo3D() {
  if (!scene3d || typeof scene3d.setBlueprintUnderlays !== 'function') return;
  scene3d.setBlueprintUnderlays(blueprintUnderlays, {
    isPresent: workspaceMode === 'present',
    isDarkTheme: getAppTheme() === 'dark'
  });
}

function cancelUnderlayInteractiveMode() {
  if (st.mode === 'calibrateUnderlay' || st.mode === 'moveUnderlay') {
    st.mode = 'idle';
    st.ulCalPts = [];
    st.ulMoveDrag = null;
    st.ulLevelId = null;
    if (scene3d?.controls) scene3d.controls.enabled = true;
    scene3d?.setUnderlayCalibrationOverlay?.([], 0);
    hint(null);
    renderUnderlayPanel();
  }
}

function setUnderlayTab(tabKey) {
  _ulActiveTab = tabKey === 'dxf' ? 'dxf' : (tabKey === 'dwg' ? 'dwg' : 'png');
  document.querySelectorAll('.ul-tab[data-ul-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.ulTab === _ulActiveTab);
  });
  ulPanePngEl?.classList.toggle('hidden', _ulActiveTab !== 'png');
  ulPaneDxfEl?.classList.toggle('hidden', _ulActiveTab !== 'dxf');
  ulPaneDwgEl?.classList.toggle('hidden', _ulActiveTab !== 'dwg');
  if (_ulActiveTab !== 'dwg') ulDwgNoticeEl?.classList.add('hidden');
}

function renderUnderlayPanel() {
  if (!underlayPanelEl) return;
  const lvId = _getUlLevelId();
  if (selUlFloorEl) {
    const levels = store.factory?.levels || [{ id: 'lv-1', name: 'Tầng 1' }];
    selUlFloorEl.innerHTML = '';
    for (const lv of levels) {
      const opt = document.createElement('option');
      opt.value = lv.id;
      const hasMark = blueprintUnderlays.has(lv.id) ? ' ●' : '';
      opt.textContent = `${lv.name || lv.id}${hasMark}`;
      selUlFloorEl.appendChild(opt);
    }
    selUlFloorEl.value = lvId;
  }

  const entry = blueprintUnderlays.get(lvId) || null;
  const invOn = entry?.kind === 'image' ? Boolean(entry.invertCadDark) : _ulDefaultInvertCad;
  const koOn = entry?.kind === 'image' ? Boolean(entry.knockoutBg) : _ulDefaultKnockout;

  const btnInv = document.getElementById('btnUlInvertCad');
  const btnKo = document.getElementById('btnUlKnockout');
  if (btnInv) {
    btnInv.classList.toggle('on', invOn);
    btnInv.setAttribute('aria-pressed', invOn ? 'true' : 'false');
  }
  if (btnKo) {
    btnKo.classList.toggle('on', koOn);
    btnKo.setAttribute('aria-pressed', koOn ? 'true' : 'false');
  }

  if (!entry) {
    if (lblUlDimsEl) lblUlDimsEl.textContent = '—';
    ulEmptyStateEl?.classList.remove('hidden');
    ulControlsBoxEl?.classList.add('hidden');
    ulDxfLayersBoxEl?.classList.add('hidden');
    return;
  }

  ulEmptyStateEl?.classList.add('hidden');
  ulControlsBoxEl?.classList.remove('hidden');

  const wM = ((Number(entry.w) || 1000) / 1000).toFixed(1);
  const hM = ((Number(entry.h) || 1000) / 1000).toFixed(1);
  const kindTag = entry.kind === 'dxf' ? 'DXF' : 'IMG';
  if (lblUlDimsEl) lblUlDimsEl.textContent = `${kindTag} · ${wM}×${hM}m`;

  const opPct = Math.round(Math.max(0.05, Math.min(1, entry.opacity ?? 0.82)) * 100);
  if (rngUlOpacityEl) rngUlOpacityEl.value = String(opPct);
  if (lblUlOpacityEl) lblUlOpacityEl.textContent = `${opPct}%`;

  const setToggleBtn = (id, isOn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('on', Boolean(isOn));
    el.setAttribute('aria-pressed', isOn ? 'true' : 'false');
  };
  setToggleBtn('btnUlCal2Pt', st.mode === 'calibrateUnderlay' && st.ulLevelId === lvId);
  setToggleBtn('btnUlMove', st.mode === 'moveUnderlay' && st.ulLevelId === lvId);
  setToggleBtn('btnUlLock', entry.locked !== false);
  setToggleBtn('btnUlSnap', entry.snapEnabled !== false);
  setToggleBtn('btnUlVisible', entry.visible !== false);
  setToggleBtn('btnUlHidePresent', entry.hideInPresent !== false);

  if (ulDxfLayersBoxEl) {
    if (entry.kind === 'dxf' && Array.isArray(entry.layers) && entry.layers.length > 0) {
      ulDxfLayersBoxEl.classList.remove('hidden');
      ulDxfLayersBoxEl.innerHTML = '';
      for (let i = 0; i < entry.layers.length; i++) {
        const lyr = entry.layers[i];
        const chip = document.createElement('label');
        chip.className = 'ul-layer-chip';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = lyr.visible !== false;
        cb.addEventListener('change', () => {
          lyr.visible = cb.checked;
          saveUnderlayIdb(lvId, entry).catch(() => {});
          syncUnderlaysTo3D();
        });
        const span = document.createElement('span');
        span.textContent = `${lyr.name} (${lyr.count})`;
        chip.appendChild(cb);
        chip.appendChild(span);
        ulDxfLayersBoxEl.appendChild(chip);
      }
    } else {
      ulDxfLayersBoxEl.classList.add('hidden');
      ulDxfLayersBoxEl.innerHTML = '';
    }
  }
}

function openUnderlayPanel(initialTab = null) {
  if (!underlayPanelEl) return;
  if (store.isViewOnlyShareLocked()) {
    toast(t('share_locked_toast'), true);
    return;
  }
  _ulSelectedLevelId = store.activeLevelId || 'lv-1';
  if (initialTab) setUnderlayTab(initialTab);
  else {
    const cur = blueprintUnderlays.get(_ulSelectedLevelId);
    if (cur?.kind === 'dxf') setUnderlayTab('dxf');
    else setUnderlayTab('png');
  }
  renderUnderlayPanel();
  underlayPanelEl.classList.remove('hidden');
  popups.bringToFront('underlay');
  scene3d?.requestRender?.();
}

function closeUnderlayPanel() {
  if (!underlayPanelEl) return;
  cancelUnderlayInteractiveMode();
  underlayPanelEl.classList.add('hidden');
  scene3d?.requestRender?.();
}

async function applyImageUnderlay(blobOrFile, name = 'clipboard.png') {
  const lvId = _getUlLevelId();
  const prev = blueprintUnderlays.get(lvId);
  const invertCadDark = prev?.kind === 'image' ? Boolean(prev.invertCadDark) : _ulDefaultInvertCad;
  const knockoutBg = prev?.kind === 'image' ? Boolean(prev.knockoutBg) : _ulDefaultKnockout;
  const maxDim = store.graphicsQuality === 'eco' ? 2048 : 3072;
  try {
    const res = await processBlueprintImage(blobOrFile, { maxDim, invertCadDark, knockoutBg });
    if (!res?.processedDataUrl || !res.imgW || !res.imgH) {
      toast('Không đọc được ảnh nền 2D', true);
      return;
    }
    const def = _computeUlDefaultCenterAndWidthMm(lvId);
    const wMm = def.widthMm;
    const hMm = Math.max(1000, Math.round(wMm * (res.imgH / Math.max(1, res.imgW))));
    const entry = {
      levelId: lvId,
      kind: 'image',
      name: String(name || 'blueprint.png'),
      x: def.x,
      y: def.y,
      w: wMm,
      h: hMm,
      rotDeg: 0,
      opacity: prev?.opacity ?? 0.82,
      visible: true,
      locked: true,
      snapEnabled: true,
      hideInPresent: true,
      invertCadDark,
      knockoutBg,
      imgW: res.imgW,
      imgH: res.imgH,
      rawDataUrl: res.rawDataUrl,
      processedDataUrl: res.processedDataUrl,
      calRefLocal: []
    };
    blueprintUnderlays.set(lvId, entry);
    _underlayRawDxfCache.delete(lvId);
    const saved = await saveUnderlayIdb(lvId, entry);
    if (saved && saved.ok === false) {
      toast(saved.error || 'Bộ nhớ cục bộ đầy — nền chỉ giữ trong phiên hiện tại', true);
    }
    setUnderlayTab('png');
    syncUnderlaysTo3D();
    renderUnderlayPanel();
    toast(`Đã nạp nền ảnh 2D (${(wMm / 1000).toFixed(1)}×${(hMm / 1000).toFixed(1)}m)`);
  } catch (err) {
    toast(`Lỗi xử lý ảnh nền 2D: ${err?.message || err}`, true);
  }
}

async function applyDxfTextUnderlay(dxfText, name = 'plan.dxf', unitOverride = null) {
  const lvId = _getUlLevelId();
  const unit = unitOverride || selUlDxfUnitEl?.value || 'auto';
  try {
    const parsed = parseDxfUnderlay(dxfText, unit);
    if (!parsed || !parsed.totalSegments) {
      toast('Tệp DXF không có đối tượng nét vẽ 2D hợp lệ', true);
      return;
    }
    const prev = blueprintUnderlays.get(lvId);
    const def = _computeUlDefaultCenterAndWidthMm(lvId);
    const entry = {
      levelId: lvId,
      kind: 'dxf',
      name: String(name || 'plan.dxf'),
      unitOverride: unit,
      x: def.x,
      y: def.y,
      w: parsed.widthMm,
      h: parsed.depthMm,
      baseWidthMm: parsed.baseWidthMm,
      baseDepthMm: parsed.baseDepthMm,
      rotDeg: 0,
      opacity: prev?.opacity ?? 0.85,
      visible: true,
      locked: true,
      snapEnabled: true,
      hideInPresent: true,
      totalSegments: parsed.totalSegments,
      layers: parsed.layers,
      segmentsByLayer: parsed.segmentsByLayer,
      snapPtsLocalMm: parsed.snapPtsLocalMm,
      calRefLocal: []
    };
    blueprintUnderlays.set(lvId, entry);
    _underlayRawDxfCache.set(lvId, { text: dxfText, name: entry.name });
    await saveUnderlayIdb(lvId, entry);
    setUnderlayTab('dxf');
    syncUnderlaysTo3D();
    renderUnderlayPanel();
    toast(`Đã nạp DXF (${parsed.totalSegments} nét · ${(entry.w / 1000).toFixed(1)}×${(entry.h / 1000).toFixed(1)}m)`);
  } catch (err) {
    toast(`Lỗi đọc tệp DXF: ${err?.message || err}`, true);
  }
}

async function applyDwgFileUnderlay(file) {
  if (!file) return;
  ulDwgNoticeEl?.classList.add('hidden');
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    const fileBase64 = btoa(bin);
    const resp = await fetch('/api/convert/dwg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64, filename: file.name || 'plan.dwg' })
    });
    const data = resp.ok ? await resp.json().catch(() => null) : null;
    if (data?.ok && data.dxf) {
      await applyDxfTextUnderlay(data.dxf, file.name || 'plan.dwg', selUlDxfUnitEl?.value || 'auto');
      return;
    }
  } catch (_) {
    // Máy tĩnh (GitHub Pages) hoặc máy local chưa cài ODA File Converter
  }
  if (ulDwgNoticeEl) {
    ulDwgNoticeEl.textContent = t('ul_dwg_no_oda');
    ulDwgNoticeEl.classList.remove('hidden');
  }
  toast(t('ul_dwg_no_oda'), true);
}

async function finishUnderlayTwoPointCalibration(lvId, ptA, ptB) {
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) {
    scene3d?.setUnderlayCalibrationOverlay?.([], 0);
    return;
  }
  const curDistM = Math.hypot(ptB.x - ptA.x, ptB.y - ptA.y) / 1000;
  const ans = await popups.prompt({
    title: t('ul_btn_cal2pt'),
    hint: t('ul_cal_prompt'),
    defaultValue: Math.max(0.5, curDistM).toFixed(2),
    okText: t('btn_confirm_ok'),
    cancelText: t('btn_cancel'),
    anchorEl: underlayPanelEl
  });
  scene3d?.setUnderlayCalibrationOverlay?.([], 0);
  if (!ans) {
    renderUnderlayPanel();
    return;
  }
  const meters = parseFloat(String(ans).replace(/,/g, '.'));
  if (!Number.isFinite(meters) || meters < 0.1) {
    toast('Khoảng cách thực tế phải ≥ 0.1 m', true);
    renderUnderlayPanel();
    return;
  }
  const cal = computeTwoPointCalibration(entry, ptA, ptB, Math.round(meters * 1000));
  if (!cal) {
    toast('Khoảng cách giữa 2 điểm quá nhỏ để căn tỷ lệ', true);
    renderUnderlayPanel();
    return;
  }
  entry.x = cal.x;
  entry.y = cal.y;
  entry.w = cal.w;
  entry.h = cal.h;
  entry.calRefLocal = cal.calRefLocal;
  await saveUnderlayIdb(lvId, entry);
  syncUnderlaysTo3D();
  renderUnderlayPanel();
  toast(`Đã căn tỷ lệ 1:1 (${(entry.w / 1000).toFixed(1)}×${(entry.h / 1000).toFixed(1)}m)`);
}

if (underlayPanelEl) {
  popups.register('underlay', underlayPanelEl, {
    handleSelector: '.ul-head',
    closeOnOutside: false,
    preserveCustomPos: true,
    onClose: () => closeUnderlayPanel()
  });
}

document.getElementById('btnMenuBlueprintUnderlay')?.addEventListener('click', () => {
  document.getElementById('projectMenuPop')?.classList.add('hidden');
  openUnderlayPanel();
});
document.getElementById('btnLayoutBlueprintUnderlay')?.addEventListener('click', () => {
  openUnderlayPanel();
});
document.getElementById('btnCloseUnderlay')?.addEventListener('click', () => {
  closeUnderlayPanel();
});

selUlFloorEl?.addEventListener('change', () => {
  cancelUnderlayInteractiveMode();
  _ulSelectedLevelId = selUlFloorEl.value;
  if (_ulSelectedLevelId && store.activeLevelId !== _ulSelectedLevelId) {
    store.setActiveLevel?.(_ulSelectedLevelId);
  }
  renderUnderlayPanel();
});

document.querySelectorAll('.ul-tab[data-ul-tab]').forEach(btn => {
  btn.addEventListener('click', () => setUnderlayTab(btn.dataset.ulTab));
});

document.getElementById('btnUlPickImg')?.addEventListener('click', () => {
  if (inpUlImgEl) { inpUlImgEl.value = ''; inpUlImgEl.click(); }
});
inpUlImgEl?.addEventListener('change', () => {
  const f = inpUlImgEl.files?.[0];
  if (f) applyImageUnderlay(f, f.name);
});

document.getElementById('btnUlPickDxf')?.addEventListener('click', () => {
  if (inpUlDxfEl) { inpUlDxfEl.value = ''; inpUlDxfEl.click(); }
});
inpUlDxfEl?.addEventListener('change', async () => {
  const f = inpUlDxfEl.files?.[0];
  if (!f) return;
  const txt = await f.text();
  applyDxfTextUnderlay(txt, f.name);
});

selUlDxfUnitEl?.addEventListener('change', () => {
  const lvId = _getUlLevelId();
  const cached = _underlayRawDxfCache.get(lvId);
  if (cached?.text) {
    applyDxfTextUnderlay(cached.text, cached.name, selUlDxfUnitEl.value);
  }
});

document.getElementById('btnUlPickDwg')?.addEventListener('click', () => {
  if (inpUlDwgEl) { inpUlDwgEl.value = ''; inpUlDwgEl.click(); }
});
inpUlDwgEl?.addEventListener('change', () => {
  const f = inpUlDwgEl.files?.[0];
  if (f) applyDwgFileUnderlay(f);
});
document.getElementById('btnUlJumpPng')?.addEventListener('click', () => {
  setUnderlayTab('png');
});

async function _toggleUnderlayImageFilter(flagKey) {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (flagKey === 'invertCadDark') _ulDefaultInvertCad = !_ulDefaultInvertCad;
  else _ulDefaultKnockout = !_ulDefaultKnockout;
  if (entry && entry.kind === 'image' && entry.rawDataUrl) {
    entry[flagKey] = !entry[flagKey];
    const maxDim = store.graphicsQuality === 'eco' ? 2048 : 3072;
    const res = await processBlueprintImage(entry.rawDataUrl, {
      maxDim,
      invertCadDark: Boolean(entry.invertCadDark),
      knockoutBg: Boolean(entry.knockoutBg)
    });
    if (res?.processedDataUrl) {
      entry.processedDataUrl = res.processedDataUrl;
      await saveUnderlayIdb(lvId, entry);
      syncUnderlaysTo3D();
    }
  }
  renderUnderlayPanel();
}

document.getElementById('btnUlInvertCad')?.addEventListener('click', () => {
  _toggleUnderlayImageFilter('invertCadDark');
});
document.getElementById('btnUlKnockout')?.addEventListener('click', () => {
  _toggleUnderlayImageFilter('knockoutBg');
});

rngUlOpacityEl?.addEventListener('input', () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  const pct = Math.max(10, Math.min(100, parseInt(rngUlOpacityEl.value, 10) || 82));
  if (lblUlOpacityEl) lblUlOpacityEl.textContent = `${pct}%`;
  if (!entry) return;
  entry.opacity = pct / 100;
  scene3d?.updateBlueprintUnderlayOpacity?.(lvId, entry.opacity);
  clearTimeout(_ulOpacitySaveTimer);
  _ulOpacitySaveTimer = setTimeout(() => {
    saveUnderlayIdb(lvId, entry).catch(() => {});
  }, 240);
});

document.getElementById('btnUlCal2Pt')?.addEventListener('click', () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  if (st.mode === 'calibrateUnderlay') {
    cancelUnderlayInteractiveMode();
    return;
  }
  cancelUnderlayInteractiveMode();
  if (store.activeLevelId !== lvId) store.setActiveLevel?.(lvId);
  st.mode = 'calibrateUnderlay';
  st.ulLevelId = lvId;
  st.ulCalPts = [];
  hint(t('ul_cal_step1'));
  renderUnderlayPanel();
});

document.getElementById('btnUlRot90')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  entry.rotDeg = ((Number(entry.rotDeg) || 0) + 90) % 360;
  scene3d?.updateBlueprintUnderlayTransform?.(lvId, entry.x, entry.y, entry.rotDeg);
  await saveUnderlayIdb(lvId, entry);
  renderUnderlayPanel();
});

document.getElementById('btnUlMove')?.addEventListener('click', () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  if (st.mode === 'moveUnderlay') {
    cancelUnderlayInteractiveMode();
    return;
  }
  cancelUnderlayInteractiveMode();
  if (entry.locked !== false) {
    entry.locked = false;
    saveUnderlayIdb(lvId, entry).catch(() => {});
  }
  if (store.activeLevelId !== lvId) store.setActiveLevel?.(lvId);
  st.mode = 'moveUnderlay';
  st.ulLevelId = lvId;
  st.ulMoveDrag = null;
  hint(t('ul_move_hint'));
  renderUnderlayPanel();
});

document.getElementById('btnUlLock')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  entry.locked = !(entry.locked !== false);
  if (entry.locked && st.mode === 'moveUnderlay') cancelUnderlayInteractiveMode();
  await saveUnderlayIdb(lvId, entry);
  renderUnderlayPanel();
});

document.getElementById('btnUlSnap')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  entry.snapEnabled = !(entry.snapEnabled !== false);
  await saveUnderlayIdb(lvId, entry);
  renderUnderlayPanel();
});

document.getElementById('btnUlAutoSlab')?.addEventListener('click', () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  const swap = Math.abs((Number(entry.rotDeg) || 0) % 180) === 90;
  const wMm = Math.max(1000, Math.round(swap ? entry.h : entry.w));
  const dMm = Math.max(1000, Math.round(swap ? entry.w : entry.h));
  const xMm = Math.round((Number(entry.x) || 0) - wMm * 0.5);
  const yMm = Math.round((Number(entry.y) || 0) - dMm * 0.5);
  store.addSlab({
    levelId: lvId,
    name: `Sàn ${(wMm / 1000).toFixed(1)}×${(dMm / 1000).toFixed(1)}m`,
    x: xMm,
    y: yMm,
    w: wMm,
    d: dMm,
    surface: 'epoxy_clean',
    color: '#cbd5e1'
  });
  toast(`Đã tạo tấm sàn khớp nền (${(wMm / 1000).toFixed(1)}×${(dMm / 1000).toFixed(1)}m)`);
});

document.getElementById('btnUlVisible')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  entry.visible = !(entry.visible !== false);
  await saveUnderlayIdb(lvId, entry);
  syncUnderlaysTo3D();
  renderUnderlayPanel();
});

document.getElementById('btnUlHidePresent')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  const entry = blueprintUnderlays.get(lvId);
  if (!entry) return;
  entry.hideInPresent = !(entry.hideInPresent !== false);
  await saveUnderlayIdb(lvId, entry);
  syncUnderlaysTo3D();
  renderUnderlayPanel();
});

document.getElementById('btnUlDelete')?.addEventListener('click', async () => {
  const lvId = _getUlLevelId();
  if (!blueprintUnderlays.has(lvId)) return;
  cancelUnderlayInteractiveMode();
  blueprintUnderlays.delete(lvId);
  _underlayRawDxfCache.delete(lvId);
  await deleteUnderlayIdb(lvId);
  syncUnderlaysTo3D();
  renderUnderlayPanel();
  toast('Đã xóa nền bản vẽ tầng hiện tại');
});

// Dán trực tiếp ảnh chụp AutoCAD (Win+Shift+S -> Ctrl+V) khi bảng Nền Bản Vẽ 2D đang mở
window.addEventListener('paste', (ev) => {
  if (!underlayPanelEl || underlayPanelEl.classList.contains('hidden')) return;
  const activeTag = String(document.activeElement?.tagName || '').toUpperCase();
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
  const items = ev.clipboardData?.items;
  if (!items || !items.length) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'file' && /^image\//i.test(it.type || '')) {
      const file = it.getAsFile();
      if (file) {
        ev.preventDefault();
        applyImageUnderlay(file, file.name || 'autocad-paste.png');
        return;
      }
    }
  }
});

// ==================== WAVE 50B + WAVE 53: ĐƯỜNG GIÓNG KHOẢNG CÁCH NGANG & CHIỀU CAO (PHÍM L) ====================
let _vGuideScratch = null;
function resolveVerticalGuidePointAt(clientX, clientY, anchorXMm, anchorYMm, levelId = 'lv-1', freeNoSnap = false) {
  if (!scene3d?.THREE || !scene3d?.camera || !canvas) return null;
  const THREE = scene3d.THREE;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  if (!_vGuideScratch) {
    _vGuideScratch = {
      camDir: new THREE.Vector3(),
      horizN: new THREE.Vector3(),
      anchorM: new THREE.Vector3(),
      plane: new THREE.Plane(),
      hitM: new THREE.Vector3()
    };
  }
  const ndc = {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1
  };
  scene3d.raycaster.setFromCamera(ndc, scene3d.camera);
  scene3d.camera.getWorldDirection(_vGuideScratch.camDir);
  _vGuideScratch.horizN.set(_vGuideScratch.camDir.x, 0, _vGuideScratch.camDir.z);
  if (_vGuideScratch.horizN.lengthSq() < 1e-6) _vGuideScratch.horizN.set(0, 0, 1);
  _vGuideScratch.horizN.normalize();
  const lvVisElevMm = store.getLevelElevationMm ? store.getLevelElevationMm(levelId) : 0;
  const lvRealElevMm = store.getLevelRealElevationMm ? store.getLevelRealElevationMm(levelId) : lvVisElevMm;
  _vGuideScratch.anchorM.set(anchorXMm * MM, lvVisElevMm * MM, anchorYMm * MM);
  _vGuideScratch.plane.setFromNormalAndCoplanarPoint(_vGuideScratch.horizN, _vGuideScratch.anchorM);
  if (!scene3d.raycaster.ray.intersectPlane(_vGuideScratch.plane, _vGuideScratch.hitM)) return null;
  let relZMm = Math.max(0, Math.round(_vGuideScratch.hitM.y / MM - lvVisElevMm));
  let snapLabel = '';

  if (!freeNoSnap) {
    const candidates = [{ z: 0, label: '0m' }];
    // 1. Cao độ các tầng khác (bao gồm tầng lệch cốt)
    for (const lv of store.factory.levels || []) {
      if (!lv) continue;
      const d = Math.round((Number(lv.elevation) || 0) - lvRealElevMm);
      if (d > 20) candidates.push({ z: d, label: localizeLevelName(lv.name) });
    }
    // 2. Đỉnh tường & đỉnh mái xưởng quanh vị trí đo
    for (const pt of store.factory.paths || []) {
      if (!pt || pt.kind !== 'wall' || (pt.levelId || 'lv-1') !== levelId) continue;
      const pts = pt.points || [];
      let nearWall = false;
      for (let i = 0; i < pts.length; i++) {
        if (Math.hypot(pts[i].x - anchorXMm, pts[i].y - anchorYMm) <= 2200) { nearWall = true; break; }
        if (i < pts.length - 1) {
          const ax = pts[i].x, ay = pts[i].y, bx = pts[i + 1].x, by = pts[i + 1].y;
          const dx = bx - ax, dy = by - ay;
          const len2 = dx * dx + dy * dy;
          const tSeg = len2 > 1 ? Math.max(0, Math.min(1, ((anchorXMm - ax) * dx + (anchorYMm - ay) * dy) / len2)) : 0;
          if (Math.hypot(anchorXMm - (ax + tSeg * dx), anchorYMm - (ay + tSeg * dy)) <= 1800) { nearWall = true; break; }
        }
      }
      if (nearWall) {
        candidates.push({ z: Math.round(Number(pt.height || 3600)), label: t('wall') });
      }
    }
    const wsId = store.resolveWorkshopIdForPoint?.(levelId, anchorXMm, anchorYMm);
    if (wsId && store.computeWorkshopWallTopStepMm) {
      candidates.push({ z: store.computeWorkshopWallTopStepMm(wsId, levelId), label: t('ws_roof_lbl') });
    }
    // 3. Đỉnh thiết bị / kệ / máy lân cận (<= 2.2m)
    for (const p of store.factory.parts || []) {
      if (!p || (p.levelId || 'lv-1') !== levelId) continue;
      if (Math.hypot((Number(p.x) || 0) - anchorXMm, (Number(p.y) || 0) - anchorYMm) <= Math.max(2200, Math.max(p.l || 0, p.w || 0) * 0.75)) {
        const topZ = Math.round((Number(p.z) || 0) + (Number(p.h) || 0));
        if (topZ >= 100) candidates.push({ z: topZ, label: p.name || p.assetId || '' });
      }
    }
    let bestCand = null;
    let bestDiff = 180;
    for (const c of candidates) {
      const diff = Math.abs(relZMm - c.z);
      if (diff <= bestDiff) {
        bestDiff = diff;
        bestCand = c;
      }
    }
    if (bestCand) {
      relZMm = bestCand.z;
      snapLabel = bestCand.label;
    } else {
      relZMm = Math.round(relZMm / 50) * 50;
    }
  }
  return { x: anchorXMm, y: anchorYMm, z: Math.max(0, relZMm), snapLabel };
}

function startGuideLineMode() {
  if (workspaceMode === 'present') setWorkspaceMode('furnish');
  if (buildTool) setBuildTool(null);
  stopPlacing();
  if (typeof cancelUnderlayInteractiveMode === 'function') cancelUnderlayInteractiveMode();
  st.mode = 'drawGuideLine';
  st.guideStart = null;
  st.guideHover = null;
  st.guideLenTyped = '';
  st.guideVertical = false;
  document.getElementById('btnGuideLineTool')?.classList.add('active');
  canvas.style.cursor = 'crosshair';
  hint(`${t('guide_line_hint')} · Z / Shift: ↕`);
  syncGuideLinesTo3D();
}

function exitGuideLineMode() {
  if (st.mode === 'drawGuideLine') st.mode = 'idle';
  st.guideStart = null;
  st.guideHover = null;
  st.guideLenTyped = '';
  st.guideVertical = false;
  scene3d?.setGuideDraftOverlay?.(null, 0);
  scene3d?.setActiveSnapAnchorHighlight?.(null);
  document.getElementById('btnGuideLineTool')?.classList.remove('active');
  if (scene3d?.controls) scene3d.controls.enabled = true;
  canvas.style.cursor = '';
  hint(null);
}

function commitGuideLineSegment(ptA, ptB) {
  if (!ptA || !ptB) return false;
  const az = Math.round(Number(ptA.z) || 0);
  const bz = Math.round(Number(ptB.z) || 0);
  const dx = ptB.x - ptA.x;
  const dy = ptB.y - ptA.y;
  const dz = bz - az;
  const lenMm = Math.round(Math.hypot(dx, dy, dz));
  if (lenMm < 20) return false;
  const lvId = store.activeLevelId || 'lv-1';
  const isVert = Math.abs(dz) >= 20 && Math.hypot(dx, dy) < 30;
  cadGuideLines.push({
    id: `gl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    levelId: lvId,
    ax: Math.round(ptA.x),
    ay: Math.round(ptA.y),
    az,
    bx: Math.round(ptB.x),
    by: Math.round(ptB.y),
    bz
  });
  syncGuideLinesTo3D();
  toast(isVert ? `📏 ↕ ${(Math.abs(dz) / 1000).toFixed(2)} m` : `📏 ${(lenMm / 1000).toFixed(2)} m`);
  return true;
}

function clearGuideLinesOnActiveLevel() {
  const lvId = store.activeLevelId || 'lv-1';
  let removed = 0;
  for (let i = cadGuideLines.length - 1; i >= 0; i--) {
    if ((cadGuideLines[i]?.levelId || 'lv-1') === lvId) {
      cadGuideLines.splice(i, 1);
      removed++;
    }
  }
  syncGuideLinesTo3D();
  if (removed > 0) {
    toast(`${t('guide_line_clear')} (${removed})`);
  }
}

document.getElementById('btnCopyLowerWalls')?.addEventListener('click', () => {
  copyLowerFloorWallsToActiveLevel();
});

document.getElementById('btnGuideLineTool')?.addEventListener('click', () => {
  if (st.mode === 'drawGuideLine') exitGuideLineMode();
  else startGuideLineMode();
});

// Cập nhật danh sách tầng trong bảng nền 2D & đường gióng khi đổi / thêm tầng
store.subscribe((topic) => {
  if (topic === 'levels' || topic === 'factory' || topic === 'all') {
    syncGuideLinesTo3D();
    syncLayoutPaneUI();
    if (underlayPanelEl && !underlayPanelEl.classList.contains('hidden')) {
      renderUnderlayPanel();
    }
  }
});

// Khôi phục bất đồng bộ các nền bản vẽ 2D cục bộ từ IndexedDB (tách biệt khỏi store.factory)
loadAllUnderlaysIdb().then((records) => {
  if (!Array.isArray(records) || !records.length) return;
  for (const rec of records) {
    if (rec && rec.levelId) {
      blueprintUnderlays.set(rec.levelId, rec);
    }
  }
  syncUnderlaysTo3D();
  if (underlayPanelEl && !underlayPanelEl.classList.contains('hidden')) {
    renderUnderlayPanel();
  }
}).catch(() => {});
