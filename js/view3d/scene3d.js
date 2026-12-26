// ==========================================================================
// Động cơ 3D Nhà Máy Khổng Lồ (Tối ưu Siêu Mượt On-Demand 60fps cho CPU i5)
// Hỗ trợ: Three.js WebGL (Procedural Industrial Solids + Ghost X-Ray + Camera Fly)
//         Kèm Chế độ Dự phòng 3D Offline thuần Canvas nếu mất mạng Internet!
// ==========================================================================

import {
  degToRad,
  getPartWorldPorts,
  isStairPart,
  isRailingPart,
  isPartitionPart,
  isPartitionDoorPart,
  isTrashChutePart,
  resolveTrashChuteSpan,
  isOutdoorChuteStyle,
  analyzeChutePath,
  getStairGeometryMetrics,
  getBarrierWallSegmentsWorldM,
  getSlabPolys,
  pointInSlab2D,
  isDoorPassThroughPart,
  isStaticParkedVehiclePart,
  subtractDoorOpeningsFromWallSegments,
  computeWallSegmentCutoutsMm,
  computeSolidWallRectsMm,
  getTrashChuteFloorFootprintBoxesM
} from '../core/snap.js';
import {
  resolveOpRoutingRule,
  resolveStageColor,
  parseLineZoneTag,
  isContainerCapablePart,
  isCrowdGroupPart,
  isWaypointPinPart,
  isElevatorPart,
  isMultiPurposeOpPart,
  isChairPart,
  isVehicleCapablePart,
  getBodyStyleOptionsForPart,
  supportsAutoRiserPillars,
  buildLineZonesIndex,
  getRoutingForLine
} from '../core/assetContract.js';
import { computeVisibleBounds } from './visibility.js';
import { LibraryModelCache } from './modelCache.js';
import { FloorMaterialSystem } from './floorMaterials.js';
import { buildUnderlayObject3D, disposeUnderlayObject3D } from './blueprintUnderlay.js';
import { getStudioPbrTextures } from './pbrStudioTextures.js';
import { getParametricModuleForPart } from '../parts/registry.js';
import { BELT_CONVEYOR_1M_MODULE, mergeConveyorStaticMeshes } from '../parts/beltConveyor1m.js';
import { isStraightConveyorPart, buildConveyorAccessoriesStandalone, getConveyorSlopeMetrics } from '../parts/conveyorAccessories.js';
import { FLOOR_MARKING_BY_ID, FLOOR_MARKING_TYPES, isPalletLikePart } from '../sim/vehicleFlow.js';
import { formatLineLabel, getLang, t } from '../core/i18n.js';

const MM_TO_M = 0.001; // 1000 mm = 1.0 unit (meter) trong không gian 3D để chống Z-fighting

const _archResCache = new WeakMap();

function _getArchPool(THREE) {
  let pool = _archResCache.get(THREE);
  if (!pool) {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.userData = { ...(unitBox.userData || {}), _sharedCached: true };
    const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    unitCyl.userData = { ...(unitCyl.userData || {}), _sharedCached: true };
    const unitSphere = new THREE.SphereGeometry(0.5, 14, 10);
    unitSphere.userData = { ...(unitSphere.userData || {}), _sharedCached: true };
    pool = { unitBox, unitCyl, unitSphere, mats: new Map() };
    _archResCache.set(THREE, pool);
  }
  return pool;
}

function _getArchMat(THREE, pool, key, spec) {
  if (pool.mats.has(key)) return pool.mats.get(key);
  const m = new THREE.MeshStandardMaterial(spec);
  m.userData = { ...(m.userData || {}), _sharedCached: true };
  pool.mats.set(key, m);
  return m;
}

function _buildArchMaterials(THREE, pool, tex, isThumb = false) {
  const mat = (key, spec) => _getArchMat(THREE, pool, key, spec);
  const pbrTex = tex || {};
  return {
    tile: mat(pbrTex.lightGrayTileMap ? 'tile_map' : 'tile_flat', {
      color: 0xe6eaef,
      map: pbrTex.lightGrayTileMap || null,
      roughness: 0.72,
      metalness: 0.04
    }),
    tileCap: mat('tile_cap', { color: 0xd8dde3, roughness: 0.58, metalness: 0.08 }),
    concrete: mat('concrete', { color: 0xcbd2d9, roughness: 0.82, metalness: 0.04 }),
    stoneCool: mat('stone_cool', { color: 0xc8d1db, roughness: 0.62, metalness: 0.06 }),
    esdPearl: mat('esd_pearl', { color: 0xe2e8f0, roughness: 0.38, metalness: 0.06 }),
    nosingDark: mat('nosing_dark', { color: 0x334155, roughness: 0.38, metalness: 0.68 }),
    nosingHazard: mat(pbrTex.hazardStripeMap ? 'nosing_hazard_map' : 'nosing_hazard_flat', {
      color: pbrTex.hazardStripeMap ? 0xffffff : 0xfacc15,
      map: pbrTex.hazardStripeMap || null,
      roughness: 0.45,
      metalness: 0.14
    }),
    hazard: mat(pbrTex.hazardStripeMap ? 'hazard_map' : 'hazard_flat', {
      color: pbrTex.hazardStripeMap ? 0xffffff : 0xeab308,
      map: pbrTex.hazardStripeMap || null,
      roughness: 0.42,
      metalness: 0.22
    }),
    steelDark: mat('steel_dark', { color: 0x3b4654, roughness: 0.42, metalness: 0.72 }),
    steelTread: mat('steel_tread', { color: 0x8f9aa8, roughness: 0.36, metalness: 0.78 }),
    galvFrame: mat('galv_frame', { color: 0xaab4be, roughness: 0.40, metalness: 0.80 }),
    galvGrate: mat(pbrTex.galvGratingMap ? 'galv_grate_map' : 'galv_grate_flat', {
      color: pbrTex.galvGratingMap ? 0xdbe2e8 : 0x9ca3af,
      map: pbrTex.galvGratingMap || null,
      roughness: 0.44,
      metalness: 0.76
    }),
    inox: mat('inox', { color: 0xd9e1e8, roughness: 0.24, metalness: 0.90 }),
    aluSilver: mat('alu_silver', { color: 0xc2cbd4, roughness: 0.30, metalness: 0.82 }),
    aluDark: mat('alu_dark', { color: 0x2f3742, roughness: 0.36, metalness: 0.70 }),
    whiteCoat: mat('white_coat', { color: 0xf1f5f9, roughness: 0.36, metalness: 0.18 }),
    yellow: mat('rail_yellow', { color: 0xf5b70a, roughness: 0.36, metalness: 0.28 }),
    red: mat('rail_red', { color: 0xdc2626, roughness: 0.38, metalness: 0.26 }),
    glassClear: mat(isThumb ? 'glass_clear_thumb' : 'glass_clear', {
      color: 0xc8e8f6,
      roughness: 0.08,
      metalness: 0.08,
      transparent: true,
      opacity: isThumb ? 0.42 : 0.34,
      depthWrite: false,
      side: THREE.DoubleSide
    }),
    glassFrostBand: mat(pbrTex.frostedBandGlassMap ? 'glass_frost_band_map' : 'glass_frost_band_flat', {
      color: 0xdcecf5,
      map: pbrTex.frostedBandGlassMap || null,
      alphaMap: pbrTex.frostedBandAlphaMap || null,
      roughness: 0.18,
      metalness: 0.06,
      transparent: true,
      opacity: pbrTex.frostedBandAlphaMap ? 0.95 : 0.45,
      depthWrite: false,
      side: THREE.DoubleSide
    }),
    glassFrost: mat('glass_frost', {
      color: 0xdde8f0,
      roughness: 0.34,
      metalness: 0.05,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide
    }),
    wireMesh: mat(pbrTex.wireMeshMap ? 'wire_mesh_map' : 'wire_mesh_flat', {
      color: pbrTex.wireMeshMap ? 0xffffff : 0x475569,
      map: pbrTex.wireMeshMap || null,
      alphaMap: pbrTex.wireMeshAlphaMap || null,
      roughness: 0.45,
      metalness: 0.62,
      transparent: true,
      alphaTest: pbrTex.wireMeshAlphaMap ? 0.30 : 0.0,
      opacity: pbrTex.wireMeshAlphaMap ? 1.0 : 0.52,
      side: THREE.DoubleSide
    }),
    felt: mat(pbrTex.acousticFeltMap ? 'felt_map' : 'felt_flat', {
      color: 0xd2d8df,
      map: pbrTex.acousticFeltMap || null,
      roughness: 0.88,
      metalness: 0.02
    }),
    panelGray: mat('panel_gray', { color: 0xd5dbe1, roughness: 0.56, metalness: 0.08 }),
    cleanPanel: mat('clean_panel', { color: 0xf2f0ea, roughness: 0.38, metalness: 0.08 }),
    gasket: mat('gasket', { color: 0x262c34, roughness: 0.72, metalness: 0.10 }),
    slabThumb: mat('slab_thumb', { color: 0xbec6cf, roughness: 0.80, metalness: 0.04 }),
    hdpeYellow: mat('chute_hdpe_yellow', { color: 0xf0b914, roughness: 0.42, metalness: 0.06 }),
    hdpeCharcoal: mat('chute_hdpe_charcoal', { color: 0x374151, roughness: 0.50, metalness: 0.14 }),
    binGreen: mat('chute_bin_green', { color: 0x2f8548, roughness: 0.44, metalness: 0.10 }),
    binAmber: mat('chute_bin_amber', { color: 0xc2863a, roughness: 0.44, metalness: 0.10 }),
    canopyRoof: mat('chute_canopy_roof', { color: 0x64748b, roughness: 0.44, metalness: 0.64 }),
    chuteXrayShell: mat('chute_xray_shell', {
      color: 0xbfe6ff,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.FrontSide
    }),
    concretePad: mat('chute_concrete_pad', { color: 0x9ca3af, roughness: 0.88, metalness: 0.04 }),
    nodeCyan: mat('chute_node_cyan', { color: 0x06b6d4, emissive: 0x0891b2, emissiveIntensity: 0.48, roughness: 0.28, metalness: 0.15 }),
    draftOk: mat('chute_draft_ok', { color: 0x10b981, emissive: 0x059669, emissiveIntensity: 0.35, transparent: true, opacity: 0.78, roughness: 0.35 }),
    draftWarn: mat('chute_draft_warn', { color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.35, transparent: true, opacity: 0.80, roughness: 0.35 }),
    draftBad: mat('chute_draft_bad', { color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.38, transparent: true, opacity: 0.82, roughness: 0.35 })
  };
}

/**
 * Dựng hình học 3D PBR dùng chung cho Cầu thang (S1–S6), Lan can (R1–R6) và Vách ngăn văn phòng (P1–P6).
 * Tái sử dụng chung unitBox/unitCyl & bảng vật liệu `_sharedCached: true` giữa Scene3D và StudioThumbRenderer.
 */
export function buildArchitecturalPartMesh(THREE, part, opts = {}) {
  const pool = _getArchPool(THREE);
  const tex = getStudioPbrTextures(THREE);
  const isThumb = Boolean(opts.isThumb);
  const state = opts.state || 'full';
  const canPick = Boolean(opts.canPick);
  const pickList = opts.pickables || null;
  const customGetMat = typeof opts.getMat === 'function' ? opts.getMat : null;
  const partId = part?.id || '__arch__';
  const lib = _buildArchMaterials(THREE, pool, tex, isThumb);

  const g = new THREE.Group();
  const resolveMat = (matObj, fallbackHex) => {
    if (customGetMat && state !== 'full') {
      return customGetMat(fallbackHex || '#94a3b8', state, Boolean(opts.isSel), matObj?.transparent ? (matObj.opacity ?? 0.45) : 1);
    }
    if (opts.isSel && customGetMat && !matObj?.transparent) {
      return customGetMat(fallbackHex || '#38bdf8', 'full', true, 1);
    }
    return matObj;
  };
  const addBox = (sx, sy, sz, px, py, pz, matObj, fallbackHex, target = g, rotZ = 0, cast = true) => {
    const m = new THREE.Mesh(pool.unitBox, resolveMat(matObj, fallbackHex));
    m.scale.set(Math.max(0.004, sx), Math.max(0.004, sy), Math.max(0.004, sz));
    m.position.set(px, py, pz);
    if (rotZ) m.rotation.z = rotZ;
    m.castShadow = cast && state === 'full' && !isThumb && !matObj?.transparent;
    m.receiveShadow = state === 'full' && !isThumb;
    m.userData.partId = partId;
    target.add(m);
    if (canPick && pickList) pickList.push(m);
    return m;
  };
  const addCyl = (d, h, px, py, pz, matObj, fallbackHex, target = g, rotZ = 0) => {
    const m = new THREE.Mesh(pool.unitCyl, resolveMat(matObj, fallbackHex));
    m.scale.set(Math.max(0.006, d), Math.max(0.006, h), Math.max(0.006, d));
    m.position.set(px, py, pz);
    if (rotZ) m.rotation.z = rotZ;
    m.castShadow = state === 'full' && !isThumb;
    m.receiveShadow = state === 'full' && !isThumb;
    m.userData.partId = partId;
    target.add(m);
    if (canPick && pickList) pickList.push(m);
    return m;
  };
  const addSphere = (d, px, py, pz, matObj, fallbackHex, target = g, cast = true) => {
    const m = new THREE.Mesh(pool.unitSphere, resolveMat(matObj, fallbackHex));
    m.scale.set(Math.max(0.008, d), Math.max(0.008, d), Math.max(0.008, d));
    m.position.set(px, py, pz);
    m.castShadow = cast && state === 'full' && !isThumb;
    m.receiveShadow = state === 'full' && !isThumb;
    m.userData.partId = partId;
    target.add(m);
    if (canPick && pickList) pickList.push(m);
    return m;
  };

  // --- 1. CẦU THANG (6 kiểu S1–S6 × thẳng / chữ L / chữ U) ---
  if (isStairPart(part)) {
    const sm = getStairGeometryMetrics(part);
    const style = part.stairStyle || 'steel_industrial';
    const isSolid = style === 'light_gray_tile' || style === 'concrete_nosing' || style === 'glass_inox' || style === 'cleanroom_esd';
    const bodyMat =
      style === 'light_gray_tile' ? lib.tile :
      style === 'concrete_nosing' ? lib.concrete :
      style === 'glass_inox' ? lib.stoneCool :
      style === 'cleanroom_esd' ? lib.esdPearl :
      style === 'open_galvanized' ? lib.galvFrame :
      lib.steelDark;
    const treadMat =
      style === 'light_gray_tile' ? lib.tile :
      style === 'concrete_nosing' ? lib.concrete :
      style === 'glass_inox' ? lib.stoneCool :
      style === 'cleanroom_esd' ? lib.esdPearl :
      style === 'open_galvanized' ? lib.galvGrate :
      lib.steelTread;
    const nosingMat =
      style === 'concrete_nosing' ? lib.nosingHazard :
      style === 'light_gray_tile' ? lib.nosingDark :
      style === 'cleanroom_esd' ? lib.aluSilver :
      null;
    const railMat =
      style === 'light_gray_tile' || style === 'glass_inox' ? lib.inox :
      style === 'concrete_nosing' ? lib.aluDark :
      style === 'cleanroom_esd' ? lib.whiteCoat :
      style === 'open_galvanized' ? lib.red :
      lib.yellow;
    const railHex = style === 'open_galvanized' ? '#dc2626' : (style === 'steel_industrial' ? '#f5b70a' : '#cbd5e1');
    const useGlassPanel = style === 'glass_inox';
    const useMidRail = style === 'steel_industrial' || style === 'open_galvanized' || style === 'cleanroom_esd' || style === 'concrete_nosing';
    const useRoundRail = style === 'light_gray_tile' || style === 'glass_inox';

    const addLandingSlab = (rect, yTopM) => {
      const lLen = Math.max(0.25, (rect.lxMax - rect.lxMin) * MM_TO_M);
      const lWid = Math.max(0.25, (rect.lzMax - rect.lzMin) * MM_TO_M);
      const cx = ((rect.lxMin + rect.lxMax) * 0.5) * MM_TO_M;
      const cz = ((rect.lzMin + rect.lzMax) * 0.5) * MM_TO_M;
      const thick = isSolid ? 0.18 : 0.085;
      addBox(lLen, thick, lWid, cx, yTopM - thick * 0.5, cz, treadMat, '#94a3b8');
      if (isSolid && style === 'light_gray_tile') {
        addBox(lLen + 0.01, 0.024, lWid + 0.01, cx, yTopM - thick - 0.012, cz, lib.tileCap, '#cbd5e1');
      }
    };

    const addLandingRailSeg = (x0M, z0M, x1M, z1M, yTopM) => {
      const dx = x1M - x0M;
      const dz = z1M - z0M;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.12) return;
      const rg = new THREE.Group();
      rg.position.set(x0M, yTopM, z0M);
      rg.rotation.y = -Math.atan2(dz, dx);
      const postCount = Math.max(2, Math.ceil(segLen / 0.9) + 1);
      for (let pi = 0; pi < postCount; pi++) {
        const px = (pi / (postCount - 1)) * segLen;
        if (useRoundRail) addCyl(0.042, 0.98, px, 0.49, 0, railMat, railHex, rg);
        else addBox(0.042, 0.98, 0.042, px, 0.49, 0, railMat, railHex, rg);
      }
      if (useRoundRail) addCyl(0.048, segLen + 0.03, segLen * 0.5, 0.98, 0, railMat, railHex, rg, Math.PI * 0.5);
      else addBox(segLen + 0.02, 0.046, 0.046, segLen * 0.5, 0.98, 0, railMat, railHex, rg);
      if (useGlassPanel) {
        addBox(Math.max(0.08, segLen - 0.06), 0.72, 0.014, segLen * 0.5, 0.50, 0, lib.glassClear, '#bae6fd', rg, 0, false);
      } else if (useMidRail) {
        addBox(segLen, 0.030, 0.030, segLen * 0.5, 0.52, 0, railMat, railHex, rg);
      }
      g.add(rg);
    };

    const addFlightRun = (x0M, z0M, y0M, x1M, z1M, y1M, fwM) => {
      const dx = x1M - x0M;
      const dz = z1M - z0M;
      const dy = y1M - y0M;
      const runM = Math.max(0.45, Math.hypot(dx, dz));
      const yaw = Math.atan2(dz, dx);
      const slopeLen = Math.hypot(runM, dy);
      const slopeAng = Math.atan2(dy, runM);
      const fg = new THREE.Group();
      fg.position.set(x0M, y0M, z0M);
      fg.rotation.y = -yaw;

      const steps = Math.max(4, Math.min(20, Math.round(dy / 0.18)));
      const stepRun = runM / steps;
      const stepRise = dy / steps;

      if (isSolid) {
        // Thân dầm xiên đặc liền khối (kiểu gạch / bê tông / đá / ESD)
        const soffit = addBox(slopeLen, 0.22, fwM * 0.98, runM * 0.5, dy * 0.5 - 0.11, 0, bodyMat, '#cbd5e1', fg, slopeAng);
        soffit.receiveShadow = state === 'full' && !isThumb;
      }
      for (let s = 0; s < steps; s++) {
        const sx = (s + 0.5) * stepRun;
        const sy = (s + 1) * stepRise;
        if (isSolid) {
          addBox(stepRun + 0.012, stepRise + 0.02, fwM * 0.98, sx, sy - (stepRise + 0.02) * 0.5, 0, treadMat, '#cbd5e1', fg);
        } else {
          addBox(stepRun * 0.96, 0.042, fwM * 0.90, sx, sy - 0.021, 0, treadMat, '#94a3b8', fg);
        }
        if (nosingMat) {
          addBox(0.046, 0.020, fwM * 0.98, s * stepRun + 0.020, sy + 0.004, 0, nosingMat, '#facc15', fg, 0, false);
        }
      }

      for (const sideSign of [-1, 1]) {
        const szOff = sideSign * fwM * 0.46;
        if (!isSolid) {
          addBox(slopeLen, 0.13, 0.055, runM * 0.5, dy * 0.5 - 0.055, szOff, bodyMat, '#475569', fg, slopeAng);
        }
        for (const tPost of [0.04, 0.35, 0.67, 0.96]) {
          if (useRoundRail) addCyl(0.042, 0.98, tPost * runM, tPost * dy + 0.49, szOff, railMat, railHex, fg);
          else addBox(0.042, 0.98, 0.042, tPost * runM, tPost * dy + 0.49, szOff, railMat, railHex, fg);
        }
        if (useRoundRail) {
          addCyl(0.048, slopeLen + 0.04, runM * 0.5, dy * 0.5 + 0.98, szOff, railMat, railHex, fg, slopeAng + Math.PI * 0.5);
        } else {
          addBox(slopeLen + 0.03, 0.046, 0.046, runM * 0.5, dy * 0.5 + 0.98, szOff, railMat, railHex, fg, slopeAng);
        }
        if (useGlassPanel) {
          addBox(slopeLen - 0.10, 0.68, 0.014, runM * 0.5, dy * 0.5 + 0.50, szOff, lib.glassClear, '#bae6fd', fg, slopeAng, false);
        } else if (useMidRail) {
          addBox(slopeLen, 0.030, 0.030, runM * 0.5, dy * 0.5 + 0.52, szOff, railMat, railHex, fg, slopeAng);
        }
      }
      g.add(fg);
    };

    const hM = sm.H * MM_TO_M;
    if (sm.shape === 'stairs_l') {
      const fwM = sm.fw * MM_TO_M;
      const lowZ = sm.lowLaneZ * MM_TO_M;
      const highX = sm.highLaneX * MM_TO_M;
      addFlightRun((-sm.L * 0.5) * MM_TO_M, lowZ, 0, (sm.L * 0.5 - sm.fw) * MM_TO_M, lowZ, hM * 0.5, fwM);
      addLandingSlab(sm.midLandingRect, hM * 0.5);
      addLandingRailSeg(sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMax * MM_TO_M, hM * 0.5);
      addLandingRailSeg(sm.midLandingRect.lxMin * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, hM * 0.5);
      addFlightRun(highX, (-sm.W * 0.5 + sm.fw) * MM_TO_M, hM * 0.5, highX, (sm.W * 0.5 - sm.topLand) * MM_TO_M, hM, fwM);
      addLandingSlab(sm.landingRect, hM);
      addLandingRailSeg(sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, hM);
      addLandingRailSeg(sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, hM);
      const legH = Math.max(0.2, hM * 0.5 - 0.12);
      addBox(0.085, legH, 0.085, (sm.midLandingRect.lxMax - 60) * MM_TO_M, legH * 0.5, (sm.midLandingRect.lzMin + 60) * MM_TO_M, bodyMat, '#475569');
      addBox(0.085, legH, 0.085, (sm.midLandingRect.lxMax - 60) * MM_TO_M, legH * 0.5, (sm.midLandingRect.lzMax - 60) * MM_TO_M, bodyMat, '#475569');
    } else if (sm.shape === 'stairs_u') {
      const fwM = sm.fw * MM_TO_M;
      const laneLowZ = sm.laneLowZ * MM_TO_M;
      const laneHighZ = sm.laneHighZ * MM_TO_M;
      addFlightRun((-sm.L * 0.5) * MM_TO_M, laneLowZ, 0, (sm.L * 0.5 - sm.midL) * MM_TO_M, laneLowZ, hM * 0.5, fwM);
      addLandingSlab(sm.midLandingRect, hM * 0.5);
      addLandingRailSeg(sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMax * MM_TO_M, hM * 0.5);
      addLandingRailSeg(sm.midLandingRect.lxMin * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMin * MM_TO_M, hM * 0.5);
      addLandingRailSeg(sm.midLandingRect.lxMin * MM_TO_M, sm.midLandingRect.lzMax * MM_TO_M, sm.midLandingRect.lxMax * MM_TO_M, sm.midLandingRect.lzMax * MM_TO_M, hM * 0.5);
      addFlightRun((sm.L * 0.5 - sm.midL) * MM_TO_M, laneHighZ, hM * 0.5, (-sm.L * 0.5 + sm.topL) * MM_TO_M, laneHighZ, hM, fwM);
      addLandingSlab(sm.landingRect, hM);
      addLandingRailSeg(sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, hM);
      addLandingRailSeg(sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, hM);
      const legH = Math.max(0.2, hM * 0.5 - 0.12);
      addBox(0.085, legH, 0.085, (sm.midLandingRect.lxMax - 60) * MM_TO_M, legH * 0.5, (sm.midLandingRect.lzMin + 60) * MM_TO_M, bodyMat, '#475569');
      addBox(0.085, legH, 0.085, (sm.midLandingRect.lxMax - 60) * MM_TO_M, legH * 0.5, (sm.midLandingRect.lzMax - 60) * MM_TO_M, bodyMat, '#475569');
    } else {
      addFlightRun((-sm.L * 0.5) * MM_TO_M, 0, 0, (sm.L * 0.5 - sm.landingL) * MM_TO_M, 0, hM, sm.W * MM_TO_M);
      addLandingSlab(sm.landingRect, hM);
      addLandingRailSeg(sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMin * MM_TO_M, hM);
      addLandingRailSeg(sm.landingRect.lxMin * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, sm.landingRect.lxMax * MM_TO_M, sm.landingRect.lzMax * MM_TO_M, hM);
    }
    return g;
  }

  const L = Math.max(0.2, Number(part.l || 2000) * MM_TO_M);
  const W = Math.max(0.04, Number(part.w || 80) * MM_TO_M);
  const H = Math.max(0.4, Number(part.h || 1050) * MM_TO_M);

  // --- 2. LAN CAN BẢO VỆ (6 kiểu R1–R6) ---
  if (isRailingPart(part)) {
    const rStyle = part.railingStyle || 'yellow_steel';
    const baseY = isThumb ? 0.07 : 0.0;
    if (isThumb) {
      addBox(L + 0.16, 0.07, Math.max(0.32, W + 0.24), 0, 0.035, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }
    const postCount = Math.max(2, Math.ceil(L / 1.0) + 1);
    const spanX = Math.max(0.16, L - 0.06);

    if (rStyle === 'gray_tile_parapet') {
      const wallH = Math.max(0.55, H - 0.19);
      const wallW = Math.max(0.13, W);
      addBox(L, wallH, wallW, 0, baseY + wallH * 0.5, 0, lib.tile, '#d8dde3');
      addBox(L + 0.03, 0.048, wallW + 0.03, 0, baseY + wallH + 0.024, 0, lib.tileCap, '#cbd5e1');
      for (let i = 0; i < postCount; i++) {
        const px = -spanX * 0.5 + (i / (postCount - 1)) * spanX;
        addCyl(0.036, 0.13, px, baseY + wallH + 0.11, 0, lib.inox, '#d9e1e8');
      }
      addCyl(0.046, L + 0.04, 0, baseY + wallH + 0.18, 0, lib.inox, '#d9e1e8', g, Math.PI * 0.5);
    } else if (rStyle === 'inox_3bar') {
      for (let i = 0; i < postCount; i++) {
        const px = -spanX * 0.5 + (i / (postCount - 1)) * spanX;
        addCyl(0.11, 0.014, px, baseY + 0.007, 0, lib.inox, '#d9e1e8');
        addCyl(0.044, H, px, baseY + H * 0.5, 0, lib.inox, '#d9e1e8');
      }
      addCyl(0.052, L + 0.04, 0, baseY + H - 0.024, 0, lib.inox, '#d9e1e8', g, Math.PI * 0.5);
      for (const f of [0.28, 0.50, 0.72]) {
        addCyl(0.020, L, 0, baseY + H * f, 0, lib.inox, '#d9e1e8', g, Math.PI * 0.5);
      }
    } else if (rStyle === 'glass_inox') {
      for (let i = 0; i < postCount; i++) {
        const px = -spanX * 0.5 + (i / (postCount - 1)) * spanX;
        addBox(0.12, 0.016, 0.12, px, baseY + 0.008, 0, lib.inox, '#d9e1e8');
        addBox(0.046, H, 0.046, px, baseY + H * 0.5, 0, lib.inox, '#d9e1e8');
      }
      addCyl(0.052, L + 0.04, 0, baseY + H - 0.024, 0, lib.inox, '#d9e1e8', g, Math.PI * 0.5);
      const bayCount = Math.max(1, postCount - 1);
      const bayW = spanX / bayCount;
      for (let bi = 0; bi < bayCount; bi++) {
        const cx = -spanX * 0.5 + (bi + 0.5) * bayW;
        addBox(Math.max(0.10, bayW - 0.08), H - 0.22, 0.014, cx, baseY + (H - 0.08) * 0.5 + 0.04, 0, lib.glassClear, '#bae6fd', g, 0, false);
        addBox(0.04, 0.04, 0.036, cx - bayW * 0.5 + 0.045, baseY + 0.26, 0, lib.aluDark, '#475569');
        addBox(0.04, 0.04, 0.036, cx - bayW * 0.5 + 0.045, baseY + H - 0.22, 0, lib.aluDark, '#475569');
      }
    } else if (rStyle === 'wire_mesh') {
      for (let i = 0; i < postCount; i++) {
        const px = -spanX * 0.5 + (i / (postCount - 1)) * spanX;
        addBox(0.12, 0.016, 0.12, px, baseY + 0.008, 0, lib.aluDark, '#334155');
        addBox(0.052, H, 0.052, px, baseY + H * 0.5, 0, lib.aluDark, '#334155');
      }
      addBox(L, 0.048, 0.048, 0, baseY + H - 0.024, 0, lib.aluDark, '#334155');
      addBox(L, 0.11, 0.028, 0, baseY + 0.065, 0, lib.aluDark, '#334155');
      const bayCount = Math.max(1, postCount - 1);
      const bayW = spanX / bayCount;
      for (let bi = 0; bi < bayCount; bi++) {
        const cx = -spanX * 0.5 + (bi + 0.5) * bayW;
        addBox(Math.max(0.10, bayW - 0.08), H - 0.22, 0.016, cx, baseY + (H + 0.06) * 0.5, 0, lib.wireMesh, '#475569', g, 0, false);
      }
    } else {
      const rMat = rStyle === 'hazard_stripe' ? lib.hazard : lib.yellow;
      const rHex = rStyle === 'hazard_stripe' ? '#eab308' : '#f5b70a';
      for (let i = 0; i < postCount; i++) {
        const px = -spanX * 0.5 + (i / (postCount - 1)) * spanX;
        addBox(0.12, 0.016, 0.12, px, baseY + 0.008, 0, rMat, rHex);
        addBox(0.050, H, 0.050, px, baseY + H * 0.5, 0, rMat, rHex);
      }
      addBox(L, 0.048, 0.048, 0, baseY + H - 0.024, 0, rMat, rHex);
      addBox(L, 0.042, 0.042, 0, baseY + H * 0.54, 0, rMat, rHex);
      addBox(L, 0.12, 0.028, 0, baseY + 0.07, 0, rMat, rHex);
    }
    return g;
  }

  // --- 3. VÁCH NGĂN VĂN PHÒNG (6 kiểu P1–P6) ---
  if (isPartitionPart(part)) {
    const isDoor = isPartitionDoorPart(part);
    const pStyle = isDoor ? 'glass_door' : (part.partitionStyle || 'full_glass');
    const baseY = isThumb ? 0.07 : 0.0;
    if (isThumb) {
      addBox(L + 0.16, 0.07, Math.max(0.36, W + 0.28), 0, 0.035, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }

    if (pStyle === 'glass_door' || isDoor) {
      const fr = lib.aluDark;
      // Cột biên trái, cột cạnh cửa tại -L/2 + 1.02, cột biên phải
      const doorEnd = Math.min(L * 0.5 - 0.08, -L * 0.5 + 1.02);
      const doorW = Math.max(0.55, doorEnd - (-L * 0.5 + 0.08));
      const doorCx = -L * 0.5 + 0.08 + doorW * 0.5;
      const sideStart = doorEnd;
      const sideW = Math.max(0.10, L * 0.5 - sideStart - 0.05);
      const doorH = Math.min(2.14, H - 0.06);

      addBox(0.08, H, W, -L * 0.5 + 0.04, baseY + H * 0.5, 0, fr, '#334155');
      addBox(0.06, H, W, sideStart, baseY + H * 0.5, 0, fr, '#334155');
      addBox(0.06, H, W, L * 0.5 - 0.03, baseY + H * 0.5, 0, fr, '#334155');
      addBox(L, 0.065, W, 0, baseY + H - 0.032, 0, fr, '#334155');
      if (H > doorH + 0.12) {
        addBox(doorW + 0.06, 0.055, W, doorCx, baseY + doorH + 0.028, 0, fr, '#334155');
        addBox(doorW, H - doorH - 0.10, 0.016, doorCx, baseY + doorH + (H - doorH) * 0.5, 0, lib.glassClear, '#bae6fd', g, 0, false);
      }
      // Cánh cửa kính nhôm có dải mờ + tay nắm inox + cùi chỏ hơi
      addBox(0.042, doorH - 0.04, 0.044, -L * 0.5 + 0.11, baseY + doorH * 0.5, 0, fr, '#334155');
      addBox(0.042, doorH - 0.04, 0.044, doorEnd - 0.05, baseY + doorH * 0.5, 0, fr, '#334155');
      addBox(doorW - 0.02, 0.055, 0.044, doorCx, baseY + doorH - 0.03, 0, fr, '#334155');
      addBox(doorW - 0.02, 0.075, 0.044, doorCx, baseY + 0.038, 0, fr, '#334155');
      addBox(Math.max(0.20, doorW - 0.12), Math.max(0.50, doorH - 0.15), 0.014, doorCx, baseY + doorH * 0.5, 0, lib.glassFrostBand, '#dbeafe', g, 0, false);
      addCyl(0.022, 0.44, doorEnd - 0.14, baseY + 1.05, 0.052, lib.inox, '#e2e8f0');
      addCyl(0.022, 0.44, doorEnd - 0.14, baseY + 1.05, -0.052, lib.inox, '#e2e8f0');
      addBox(0.18, 0.048, 0.055, -L * 0.5 + 0.24, baseY + doorH - 0.08, 0.042, lib.aluSilver, '#cbd5e1');
      // Ô kính cố định bên phải
      if (sideW > 0.15) {
        addBox(sideW, 0.06, W, sideStart + sideW * 0.5 + 0.025, baseY + 0.03, 0, fr, '#334155');
        addBox(sideW, H - 0.12, 0.016, sideStart + sideW * 0.5 + 0.025, baseY + H * 0.5, 0, lib.glassFrostBand, '#dbeafe', g, 0, false);
      }
    } else if (pStyle === 'half_panel_glass') {
      const fr = lib.aluSilver;
      const midH = Math.min(1.12, H * 0.48);
      const bayCount = Math.max(1, Math.round(L / 1.2));
      const bayW = L / bayCount;
      addBox(L, 0.055, W, 0, baseY + H - 0.028, 0, fr, '#cbd5e1');
      addBox(L, 0.055, W, 0, baseY + midH, 0, fr, '#cbd5e1');
      addBox(L, 0.065, W, 0, baseY + 0.032, 0, fr, '#cbd5e1');
      for (let i = 0; i <= bayCount; i++) {
        addBox(0.055, H, W, -L * 0.5 + i * bayW, baseY + H * 0.5, 0, fr, '#cbd5e1');
      }
      addBox(L - 0.04, midH - 0.08, W * 0.62, 0, baseY + midH * 0.5, 0, lib.panelGray, '#cbd5e1');
      addBox(L - 0.04, H - midH - 0.08, 0.016, 0, baseY + midH + (H - midH) * 0.5, 0, lib.glassClear, '#bae6fd', g, 0, false);
    } else if (pStyle === 'low_cubicle') {
      const fr = lib.aluSilver;
      const topGlassH = Math.min(0.32, H * 0.24);
      const lowerH = Math.max(0.60, H - topGlassH - 0.08);
      const bayCount = Math.max(1, Math.round(L / 1.0));
      const bayW = L / bayCount;
      addBox(L, 0.042, W + 0.01, 0, baseY + H - 0.021, 0, fr, '#cbd5e1');
      addBox(L, 0.038, W + 0.01, 0, baseY + lowerH + 0.04, 0, fr, '#cbd5e1');
      addBox(L, 0.065, W + 0.01, 0, baseY + 0.033, 0, fr, '#cbd5e1');
      for (let i = 0; i <= bayCount; i++) {
        const px = -L * 0.5 + i * bayW;
        addBox(0.045, H, W + 0.01, px, baseY + H * 0.5, 0, fr, '#cbd5e1');
        // Chân đứng chữ T di động
        addBox(0.048, 0.022, 0.44, px, baseY + 0.011, 0, fr, '#94a3b8');
      }
      addBox(L - 0.04, lowerH - 0.04, W * 0.72, 0, baseY + lowerH * 0.5 + 0.04, 0, lib.felt, '#b8c0ca');
      addBox(L - 0.04, topGlassH, 0.014, 0, baseY + lowerH + 0.06 + topGlassH * 0.5, 0, lib.glassFrost, '#dbeafe', g, 0, false);
    } else if (pStyle === 'cleanroom_panel') {
      const bayCount = Math.max(1, Math.round(L / 1.2));
      const bayW = L / bayCount;
      addBox(L, H, W, 0, baseY + H * 0.5, 0, lib.cleanPanel, '#f1f5f9');
      addBox(L + 0.01, 0.095, W + 0.016, 0, baseY + 0.048, 0, lib.aluSilver, '#cbd5e1');
      addBox(L + 0.01, 0.045, W + 0.012, 0, baseY + H - 0.022, 0, lib.aluSilver, '#cbd5e1');
      for (let i = 1; i < bayCount; i++) {
        addBox(0.018, H, W + 0.008, -L * 0.5 + i * bayW, baseY + H * 0.5, 0, lib.aluSilver, '#cbd5e1');
      }
      for (let bi = 0; bi < bayCount; bi++) {
        const cx = -L * 0.5 + (bi + 0.5) * bayW;
        const winW = Math.min(0.62, bayW * 0.54);
        const winH = Math.min(0.76, H * 0.34);
        const winY = baseY + H * 0.56;
        addBox(winW + 0.05, winH + 0.05, W + 0.014, cx, winY, 0, lib.gasket, '#1f2937');
        addBox(winW, winH, W + 0.022, cx, winY, 0, lib.glassClear, '#bae6fd', g, 0, false);
      }
    } else if (pStyle === 'solid_acoustic') {
      const bayCount = Math.max(1, Math.round(L / 0.85));
      const bayW = L / bayCount;
      addBox(L, H, W, 0, baseY + H * 0.5, 0, lib.felt, '#cbd5e1');
      addBox(L + 0.01, 0.085, W + 0.014, 0, baseY + 0.042, 0, lib.aluSilver, '#94a3b8');
      addBox(L + 0.01, 0.040, W + 0.012, 0, baseY + H - 0.020, 0, lib.aluSilver, '#94a3b8');
      for (let i = 1; i < bayCount; i++) {
        addBox(0.016, H - 0.12, W + 0.006, -L * 0.5 + i * bayW, baseY + H * 0.5 + 0.02, 0, lib.aluSilver, '#94a3b8');
      }
    } else {
      // P1 — full_glass
      const fr = lib.aluDark;
      const bayCount = Math.max(1, Math.round(L / 1.2));
      const bayW = L / bayCount;
      addBox(L, 0.062, W, 0, baseY + H - 0.031, 0, fr, '#334155');
      addBox(L, 0.062, W, 0, baseY + 0.031, 0, fr, '#334155');
      for (let i = 0; i <= bayCount; i++) {
        addBox(0.058, H, W, -L * 0.5 + i * bayW, baseY + H * 0.5, 0, fr, '#334155');
      }
      addBox(L - 0.05, H - 0.12, 0.016, 0, baseY + H * 0.5, 0, lib.glassFrostBand, '#dbeafe', g, 0, false);
    }
    return g;
  }

  // --- 4. CỘT THÉP CHỮ H (`st-column-h`) ---
  if (part.shape === 'column') {
    const baseY = isThumb ? 0.08 : 0.0;
    const plateL = L * 1.48;
    const plateW = W * 1.48;
    if (isThumb) {
      addBox(plateL + 0.18, 0.08, plateW + 0.18, 0, 0.04, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }
    const flThk = Math.max(0.045, W * 0.13);
    const webThk = Math.max(0.036, L * 0.11);
    // Bản mã chân cột + 4 bu-lông neo + 4 bản cánh tăng cứng
    addBox(plateL, 0.042, plateW, 0, baseY + 0.021, 0, lib.aluDark, '#334155');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addCyl(0.036, 0.068, sx * (plateL * 0.36), baseY + 0.055, sz * (plateW * 0.36), lib.inox, '#e2e8f0');
      }
      // Gân tăng cứng chân cột bám cánh & bụng chữ H
      addBox(0.028, 0.24, Math.max(0.06, plateW * 0.22), sx * (L * 0.30), baseY + 0.16, -W * 0.48, lib.steelDark, '#475569');
      addBox(0.028, 0.24, Math.max(0.06, plateW * 0.22), sx * (L * 0.30), baseY + 0.16, W * 0.48, lib.steelDark, '#475569');
    }
    // 2 cánh ngoài + bụng giữa chữ H
    const colH = Math.max(0.5, H - 0.04);
    addBox(L, colH, flThk, 0, baseY + 0.04 + colH * 0.5, -W * 0.5 + flThk * 0.5, lib.steelDark, '#475569');
    addBox(L, colH, flThk, 0, baseY + 0.04 + colH * 0.5, W * 0.5 - flThk * 0.5, lib.steelDark, '#475569');
    addBox(webThk, colH, Math.max(0.08, W - flThk * 1.6), 0, baseY + 0.04 + colH * 0.5, 0, lib.galvFrame, '#94a3b8');
    // Bản mã đỉnh liên kết kèo mái + bu-lông
    addBox(plateL * 0.94, 0.038, plateW * 0.94, 0, baseY + H - 0.019, 0, lib.aluDark, '#334155');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addCyl(0.032, 0.046, sx * (plateL * 0.32), baseY + H + 0.010, sz * (plateW * 0.32), lib.inox, '#e2e8f0');
      }
    }
    // Dải sơn vàng cảnh báo chân cột công nghiệp
    addBox(L + 0.014, 0.22, W + 0.014, 0, baseY + 0.36, 0, lib.hazard, '#facc15', g, 0, false);
    return g;
  }

  // --- 5. CỬA ĐI 1 CÁNH (`st-door`) ---
  if (part.shape === 'door') {
    const baseY = isThumb ? 0.07 : 0.0;
    const frameW = Math.max(0.18, W);
    if (isThumb) {
      addBox(L + 0.24, 0.07, frameW + 0.26, 0, 0.035, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }
    // Khung bao nhôm định hình 3 cạnh + bậu nhôm
    addBox(L, 0.075, frameW, 0, baseY + H - 0.038, 0, lib.aluDark, '#334155');
    addBox(0.070, H, frameW, -L * 0.5 + 0.035, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    addBox(0.070, H, frameW, L * 0.5 - 0.035, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    addBox(L + 0.02, 0.024, frameW + 0.04, 0, baseY + 0.012, 0, lib.aluSilver, '#cbd5e1');
    // Cánh cửa composite phẳng + ốp chân inox chống va đạp
    const leafW = Math.max(0.45, L - 0.145);
    const leafH = Math.max(1.2, H - 0.095);
    addBox(leafW, leafH, 0.056, 0, baseY + leafH * 0.5 + 0.015, 0, lib.panelGray, '#cbd5e1');
    addBox(leafW - 0.02, 0.22, 0.064, 0, baseY + 0.13, 0, lib.aluSilver, '#94a3b8');
    // Ô kính quan sát dọc trên cánh + ron cao su đen
    const winW = Math.min(0.24, leafW * 0.30);
    const winH = Math.min(0.86, leafH * 0.42);
    const winX = leafW * 0.16;
    const winY = baseY + leafH * 0.62;
    addBox(winW + 0.045, winH + 0.045, 0.066, winX, winY, 0, lib.gasket, '#1f2937');
    addBox(winW, winH, 0.074, winX, winY, 0, lib.glassClear, '#bae6fd', g, 0, false);
    // 3 bản lề cối trái + tay nắm gạt inox 2 mặt + ổ khóa
    for (const fy of [0.18, 0.50, 0.82]) {
      addCyl(0.028, 0.095, -L * 0.5 + 0.072, baseY + leafH * fy, 0.036, lib.aluDark, '#334155');
    }
    const hdX = L * 0.5 - 0.16;
    for (const sz of [-1, 1]) {
      addBox(0.044, 0.16, 0.014, hdX, baseY + 1.00, sz * 0.034, lib.inox, '#e2e8f0');
      addBox(0.135, 0.024, 0.024, hdX - 0.048, baseY + 1.02, sz * 0.068, lib.inox, '#e2e8f0');
    }
    return g;
  }

  // --- 6. CỬA SỔ KÍNH (`st-window`) ---
  if (part.shape === 'window') {
    const baseY = isThumb ? 0.07 : 0.0;
    const frameW = Math.max(0.16, W);
    if (isThumb) {
      addBox(L + 0.20, 0.07, frameW + 0.24, 0, 0.035, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }
    // Khung nhôm 4 cạnh + bậu cửa nhô 2 mặt
    addBox(L, 0.062, frameW, 0, baseY + H - 0.031, 0, lib.aluDark, '#334155');
    addBox(L + 0.04, 0.058, frameW + 0.08, 0, baseY + 0.029, 0, lib.aluSilver, '#cbd5e1');
    addBox(0.062, H, frameW, -L * 0.5 + 0.031, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    addBox(0.062, H, frameW, L * 0.5 - 0.031, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    // Đố dọc chia khoang + thanh ngang trên + kính cường lực trong
    const panes = Math.max(2, Math.round(L / 0.85));
    for (let i = 1; i < panes; i++) {
      addBox(0.046, H - 0.10, frameW * 0.78, -L * 0.5 + (i / panes) * L, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    }
    addBox(L - 0.10, 0.042, frameW * 0.72, 0, baseY + H * 0.70, 0, lib.aluDark, '#334155');
    addBox(L - 0.09, H - 0.10, 0.018, 0, baseY + H * 0.5, 0, lib.glassClear, '#7dd3fc', g, 0, false);
    return g;
  }

  // --- 7. CỬA CUỐN DỰ PHÒNG (`roller_door` — chỉ dùng khi mở file lưu cũ) ---
  if (part.shape === 'roller_door') {
    const baseY = isThumb ? 0.07 : 0.0;
    const frameW = Math.max(0.20, W);
    addBox(0.09, H, frameW * 1.15, -L * 0.5 + 0.045, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    addBox(0.09, H, frameW * 1.15, L * 0.5 - 0.045, baseY + H * 0.5, 0, lib.aluDark, '#334155');
    addBox(L, 0.36, frameW * 1.45, 0, baseY + H - 0.18, 0, lib.steelDark, '#334155');
    const curtainH = H * 0.34;
    addBox(L - 0.14, curtainH, 0.055, 0, baseY + H - 0.36 - curtainH * 0.5, 0, lib.aluSilver, '#cbd5e1');
    const slats = Math.max(3, Math.floor(curtainH / 0.14));
    for (let si = 0; si < slats; si++) {
      addBox(L - 0.12, 0.018, 0.068, 0, baseY + H - 0.38 - si * (curtainH / slats), 0, lib.aluDark, '#475569');
    }
    return g;
  }

  // --- 8. CẦU TRƯỢT / ỐNG XẢ RÁC ĐA TẦNG (7 kiểu C1–C7, hỗ trợ xuyên nhiều tầng & xoay hướng nạp/xả) ---
  if (isTrashChutePart(part)) {
    const style = part.chuteStyle || 'inclined_tube';
    const L = Math.max(0.7, (Number(part.l) || 1400) * MM_TO_M);
    const W = Math.max(0.7, (Number(part.w) || 1200) * MM_TO_M);
    const levelsArr = isThumb ? [] : (opts.levels || []);
    const span = resolveTrashChuteSpan(part, levelsArr);
    const totalH = isThumb
      ? Math.max(1.8, Math.min(3.8, (Number(part.h) || 3600) * MM_TO_M))
      : Math.max(1.2, span.totalSpanMm * MM_TO_M);
    const intakeYs = isThumb ? [totalH] : span.intakeOffsetsMm.map(mm => mm * MM_TO_M);
    const omitUpperIntakes = !isThumb && Boolean(opts.omitUpperIntakes);
    const intakeRad = -degToRad(Number(part.intakeDirDeg) || 0);
    const dischargeRad = -degToRad(Number(part.dischargeDirDeg) || 0);
    const hasCatchBin = part.hasCatchBin !== false;
    const chuteXrayOn = !isThumb && state === 'full' && Boolean(opts.chuteXray || part.chuteXray);
    const markShell = (mesh) => {
      if (!mesh) return mesh;
      mesh.userData.isChuteShell = true;
      mesh.userData.solidMat = mesh.material;
      mesh.userData.solidCastShadow = mesh.castShadow;
      if (chuteXrayOn) {
        mesh.material = lib.chuteXrayShell;
        mesh.castShadow = false;
        mesh.renderOrder = 1;
      }
      return mesh;
    };

    const addBoxRot = (sx, sy, sz, px, py, pz, matObj, fallbackHex, target = g, rx = 0, ry = 0, rz = 0, cast = true) => {
      const m = addBox(sx, sy, sz, px, py, pz, matObj, fallbackHex, target, rz, cast);
      if (rx) m.rotation.x = rx;
      if (ry) m.rotation.y = ry;
      return m;
    };
    const addCylRot = (d, h, px, py, pz, matObj, fallbackHex, target = g, rx = 0, ry = 0, rz = 0) => {
      const m = addCyl(d, h, px, py, pz, matObj, fallbackHex, target, rz);
      if (rx) m.rotation.x = rx;
      if (ry) m.rotation.y = ry;
      return m;
    };
    const addBollard = (parent, bx, bz) => {
      addBox(0.20, 0.035, 0.20, bx, 0.018, bz, lib.steelDark, '#334155', parent);
      addCyl(0.11, 0.84, bx, 0.44, bz, lib.yellow, '#eab308', parent);
      addCyl(0.116, 0.14, bx, 0.72, bz, lib.gasket, '#1f2937', parent);
    };
    const addOutdoorBinBay = (parent, bx, bz, yawRad = 0, isMeshBin = false, withCanopy = true) => {
      const bayGrp = new THREE.Group();
      bayGrp.position.set(bx, 0, bz);
      bayGrp.rotation.y = yawRad;
      // Tấm bê tông nền bãi tập kết thùng rác ngoài trời
      addBox(2.05, 0.06, 1.65, 0, 0.03, 0, lib.concretePad, '#9ca3af', bayGrp, 0, false);
      if (isMeshBin) {
        addCatchBin(bayGrp, 0, 0, 1.32, 0.96, 0.78, lib.wireMesh, '#64748b', true);
      } else {
        // Thùng skip thép công nghiệp xanh đậm có gân tăng cứng
        addCatchBin(bayGrp, 0, 0, 1.42, 1.02, 0.80, lib.binGreen, '#2f8548', false);
        addBox(1.46, 0.055, 0.04, 0, 0.56, -0.52, lib.steelDark, '#334155', bayGrp);
        addBox(1.46, 0.055, 0.04, 0, 0.56, 0.52, lib.steelDark, '#334155', bayGrp);
      }
      if (withCanopy) {
        const cw = 1.98;
        const cd = 1.56;
        const ch = 1.78;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addBox(0.065, ch, 0.065, sx * (cw * 0.46), ch * 0.5, sz * (cd * 0.44), lib.steelDark, '#334155', bayGrp);
          }
        }
        addBox(cw * 0.92, 0.055, 0.055, 0, ch - 0.03, -cd * 0.44, lib.steelDark, '#334155', bayGrp);
        addBox(cw * 0.92, 0.055, 0.055, 0, ch - 0.03, cd * 0.44, lib.steelDark, '#334155', bayGrp);
        addBoxRot(cw + 0.14, 0.055, cd + 0.22, 0, ch + 0.05, 0, lib.canopyRoof, '#64748b', bayGrp, 0.10, 0, 0);
        // Đường sóng tôn mái che
        for (let ri = -3; ri <= 3; ri++) {
          addBoxRot(0.035, 0.03, cd + 0.18, ri * (cw * 0.14), ch + 0.08, 0, lib.aluSilver, '#94a3b8', bayGrp, 0.10, 0, 0, false);
        }
      }
      addBollard(bayGrp, 0.94, -0.68);
      addBollard(bayGrp, 0.94, 0.68);
      parent.add(bayGrp);
    };
    const addOutdoorSupportColumn = (parent, sx, topY, sz, spanW = 0.65, yawRad = 0, kind = 'aframe') => {
      if (topY < 0.35) return;
      const supGrp = new THREE.Group();
      supGrp.position.set(sx, 0, sz);
      supGrp.rotation.y = yawRad;
      const halfZ = Math.max(0.28, spanW * 0.56);
      if (kind === 'bracket') {
        // Tay công-xôn bắt sát mặt đứng tường ngoài (O4)
        addBox(0.54, 0.18, 0.04, 0, topY, -0.54, lib.steelDark, '#334155', supGrp);
        addBox(0.07, 0.08, 0.60, -0.18, topY, -0.26, lib.steelDark, '#334155', supGrp);
        addBox(0.07, 0.08, 0.60, 0.18, topY, -0.26, lib.steelDark, '#334155', supGrp);
        addBoxRot(0.06, 0.06, 0.62, 0, topY - 0.24, -0.32, lib.galvFrame, '#94a3b8', supGrp, -0.68, 0, 0);
      } else {
        // Bệ bê tông + chân trụ thép ngoài trời (chữ A / giàn hộp / khung cổng)
        addBox(0.46, 0.12, halfZ * 2 + 0.36, 0, 0.06, 0, lib.concretePad, '#9ca3af', supGrp, 0, false);
        const legH = Math.max(0.25, topY - 0.10);
        const splay = kind === 'truss' ? 0.0 : 0.12;
        addBox(0.095, legH, 0.095, 0, 0.10 + legH * 0.5, -halfZ - splay * 0.35, lib.steelDark, '#334155', supGrp);
        addBox(0.095, legH, 0.095, 0, 0.10 + legH * 0.5, halfZ + splay * 0.35, lib.steelDark, '#334155', supGrp);
        addBox(0.14, 0.09, halfZ * 2 + 0.22, 0, topY, 0, lib.steelDark, '#334155', supGrp);
        const tieLevels = kind === 'truss' ? Math.max(2, Math.floor(legH / 1.05)) : 1;
        for (let ti = 1; ti <= tieLevels; ti++) {
          const ty = 0.12 + (ti / (tieLevels + 0.4)) * legH;
          addBox(0.06, 0.06, halfZ * 2 + 0.08, 0, ty, 0, lib.galvFrame, '#94a3b8', supGrp);
          if (kind === 'truss' && ti > 1) {
            const prevY = 0.12 + ((ti - 1) / (tieLevels + 0.4)) * legH;
            const diagLen = Math.hypot(halfZ * 1.85, ty - prevY);
            const diagAng = Math.atan2(ty - prevY, halfZ * 1.85);
            addBoxRot(0.045, 0.045, diagLen, 0, (ty + prevY) * 0.5, 0, lib.galvFrame, '#94a3b8', supGrp, diagAng, 0, 0);
          }
        }
      }
      parent.add(supGrp);
    };
    const addChuteSegment3D = (parent, p0M, p1M, profStyle, diamM) => {
      const dir = new THREE.Vector3().subVectors(p1M, p0M);
      const segLen = dir.length();
      if (segLen < 0.08) return;
      const fwd = dir.clone().normalize();
      const refUp = Math.abs(fwd.y) > 0.985 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      // Cơ sở trực chuẩn thuận tay phải (x × y = z, det = +1) để trục +Z dọc thân ống & +Y luôn hướng lên trời!
      const right = new THREE.Vector3().crossVectors(refUp, fwd).normalize();
      const upPerp = new THREE.Vector3().crossVectors(fwd, right).normalize();
      const basis = new THREE.Matrix4().makeBasis(right, upPerp, fwd);

      const segGrp = new THREE.Group();
      segGrp.position.copy(p0M).add(p1M).multiplyScalar(0.5);
      segGrp.quaternion.setFromRotationMatrix(basis);

      if (profStyle === 'outdoor_box') {
        // O2: Ống hộp vuông kín mạ kẽm + bích nối bulông + cửa thăm chống kẹt bên hông
        markShell(addBox(diamM, diamM, segLen + 0.04, 0, 0, 0, lib.galvFrame, '#94a3b8', segGrp));
        const modCnt = Math.max(1, Math.round(segLen / 1.65));
        for (let mi = 0; mi <= modCnt; mi++) {
          const lz = ((mi / modCnt) - 0.5) * segLen;
          addBox(diamM + 0.095, diamM + 0.095, 0.055, 0, 0, lz, lib.steelDark, '#334155', segGrp);
          addBox(diamM + 0.055, diamM + 0.055, 0.072, 0, 0, lz, lib.gasket, '#1f2937', segGrp);
        }
        if (segLen >= 1.45) {
          const hatchCnt = Math.max(1, Math.floor(segLen / 2.2));
          for (let hi = 0; hi < hatchCnt; hi++) {
            const hz = ((hi + 0.5) / hatchCnt - 0.5) * segLen;
            markShell(addBox(0.045, diamM * 0.56, 0.56, diamM * 0.5 + 0.02, 0, hz, lib.inox, '#cbd5e1', segGrp));
            addBox(0.06, 0.14, 0.05, diamM * 0.5 + 0.045, 0, hz + 0.22, lib.steelDark, '#334155', segGrp);
            markShell(addBox(0.045, diamM * 0.56, 0.56, -diamM * 0.5 - 0.02, 0, hz, lib.inox, '#cbd5e1', segGrp));
          }
        }
      } else if (profStyle === 'outdoor_canopy' || profStyle === 'open_u_trough') {
        // O3: Máng chữ U thép không gỉ + mái vòm tôn cong che mưa 5 múi + khung gân vòm
        const tw = Math.max(0.55, diamM);
        const wallH = Math.max(0.28, tw * 0.44);
        addBox(tw, 0.05, segLen + 0.04, 0, -wallH * 0.5, 0, lib.inox, '#cbd5e1', segGrp);
        markShell(addBox(0.045, wallH, segLen + 0.04, -tw * 0.5 + 0.022, 0, 0, lib.galvFrame, '#94a3b8', segGrp));
        markShell(addBox(0.045, wallH, segLen + 0.04, tw * 0.5 - 0.022, 0, 0, lib.galvFrame, '#94a3b8', segGrp));
        if (profStyle === 'outdoor_canopy') {
          const archR = tw * 0.56;
          const facets = 5;
          const stepA = Math.PI / facets;
          for (let fi = 0; fi < facets; fi++) {
            const a = -Math.PI * 0.5 + (fi + 0.5) * stepA;
            const fx = Math.sin(a) * archR;
            const fy = wallH * 0.45 + Math.cos(a) * archR * 0.72;
            const chordW = archR * stepA * 1.12;
            markShell(addBoxRot(chordW, 0.036, segLen + 0.08, fx, fy, 0, lib.canopyRoof, '#64748b', segGrp, 0, 0, -a));
          }
          const ribCnt = Math.max(2, Math.round(segLen / 1.35));
          for (let ri = 0; ri <= ribCnt; ri++) {
            const rz = ((ri / ribCnt) - 0.5) * segLen;
            addBox(tw + 0.12, 0.045, 0.045, 0, wallH * 0.48, rz, lib.steelDark, '#334155', segGrp);
            addBox(tw * 0.62, 0.04, 0.045, 0, wallH * 0.45 + archR * 0.74, rz, lib.steelDark, '#334155', segGrp);
          }
        }
        // Dải vạch cảnh báo vàng-đen ở miệng xả cuối máng
        addBox(tw + 0.05, 0.06, 0.24, 0, -wallH * 0.5 - 0.01, segLen * 0.5 - 0.14, lib.hazard, '#eab308', segGrp);
      } else {
        // O1 / O4 / Ống tròn bích kín mạ kẽm ngoài trời (mô-đun 1.55m nối bích + gioăng EPDM)
        markShell(addCylRot(diamM, segLen + 0.04, 0, 0, 0, lib.inox, '#cbd5e1', segGrp, Math.PI * 0.5, 0, 0));
        const modCnt = Math.max(1, Math.round(segLen / 1.55));
        for (let mi = 0; mi <= modCnt; mi++) {
          const lz = ((mi / modCnt) - 0.5) * segLen;
          addCylRot(diamM + 0.11, 0.052, 0, 0, lz, lib.steelDark, '#334155', segGrp, Math.PI * 0.5, 0, 0);
          addCylRot(diamM + 0.065, 0.072, 0, 0, lz, lib.gasket, '#1f2937', segGrp, Math.PI * 0.5, 0, 0);
        }
      }
      parent.add(segGrp);
    };

    const addCatchBin = (parent, bx, bz, bw, bd, bh, bodyMat, hexCol, isWireCage = false) => {
      const wheelR = 0.075;
      const bodyY = wheelR * 2 + bh * 0.5;
      if (isWireCage) {
        addBox(bw, 0.045, bd, bx, wheelR * 2 + 0.022, bz, lib.galvFrame, '#94a3b8', parent);
        addBox(bw, bh, 0.024, bx, bodyY, bz - bd * 0.5 + 0.012, lib.wireMesh, '#64748b', parent, 0, false);
        addBox(bw, bh, 0.024, bx, bodyY, bz + bd * 0.5 - 0.012, lib.wireMesh, '#64748b', parent, 0, false);
        addBox(0.024, bh, bd, bx - bw * 0.5 + 0.012, bodyY, bz, lib.wireMesh, '#64748b', parent, 0, false);
        addBox(0.024, bh, bd, bx + bw * 0.5 - 0.012, bodyY, bz, lib.wireMesh, '#64748b', parent, 0, false);
        const postT = 0.036;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addBox(postT, bh + 0.04, postT, bx + sx * (bw * 0.5 - 0.018), bodyY, bz + sz * (bd * 0.5 - 0.018), lib.galvFrame, '#94a3b8', parent);
          }
        }
        addBox(bw + 0.03, 0.035, 0.035, bx, wheelR * 2 + bh, bz - bd * 0.5 + 0.018, lib.galvFrame, '#94a3b8', parent);
        addBox(bw + 0.03, 0.035, 0.035, bx, wheelR * 2 + bh, bz + bd * 0.5 - 0.018, lib.galvFrame, '#94a3b8', parent);
        addBox(0.035, 0.035, bd + 0.03, bx - bw * 0.5 + 0.018, wheelR * 2 + bh, bz, lib.galvFrame, '#94a3b8', parent);
        addBox(0.035, 0.035, bd + 0.03, bx + bw * 0.5 - 0.018, wheelR * 2 + bh, bz, lib.galvFrame, '#94a3b8', parent);
      } else {
        addBox(bw, bh, bd, bx, bodyY, bz, bodyMat, hexCol, parent);
        addBox(bw + 0.07, 0.055, bd + 0.07, bx, wheelR * 2 + bh - 0.02, bz, bodyMat, hexCol, parent);
        addBox(bw * 0.84, 0.03, bd * 0.84, bx, wheelR * 2 + bh + 0.008, bz, lib.gasket, '#1f2937', parent);
        addCyl(0.028, bd * 0.72, bx + bw * 0.5 + 0.06, wheelR * 2 + bh - 0.08, bz, lib.aluDark, '#334155', parent, Math.PI * 0.5);
      }
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(wheelR * 1.9, 0.055, bx + sx * (bw * 0.36), wheelR, bz + sz * (bd * 0.36), lib.gasket, '#1e293b', parent, Math.PI * 0.5);
        }
      }
    };

    const addUpperGuard = (parent, cx, topY, cz, gx, gz, railMat, railHex, openPlusX = true) => {
      const rh = 0.96;
      const postT = 0.036;
      const halfX = gx * 0.5;
      const halfZ = gz * 0.5;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(postT, rh, cx + sx * halfX, topY + rh * 0.5, cz + sz * halfZ, railMat, railHex, parent);
        }
      }
      for (const barY of [topY + rh, topY + rh * 0.52]) {
        addBox(gx, 0.034, 0.034, cx, barY, cz - halfZ, railMat, railHex, parent);
        addBox(gx, 0.034, 0.034, cx, barY, cz + halfZ, railMat, railHex, parent);
        addBox(0.034, 0.034, gz, cx - halfX, barY, cz, railMat, railHex, parent);
        if (!openPlusX) {
          addBox(0.034, 0.034, gz, cx + halfX, barY, cz, railMat, railHex, parent);
        }
      }
    };

    if (isThumb) {
      addBox(L + 0.35, 0.06, W + 0.35, 0, 0.03, 0, lib.slabThumb, '#cbd5e1', g, 0, false);
    }

    const diamM = Math.max(0.35, Math.min(1.20, (Number(part.chuteDiameterMm) || (style === 'outdoor_canopy' ? 700 : style === 'outdoor_box' ? 650 : 600)) * MM_TO_M));
    const autoSupp = part.autoSupports !== false;
    const isCustomPolyline =
      (Array.isArray(part.chutePath) && part.chutePath.length >= 2) ||
      (isThumb && Boolean(part.isChuteDrawTool));

    if (isCustomPolyline) {
      // Tuyến ống trượt 3D vẽ bằng nét (Polyline Chute — giữ nguyên đường nét khi đổi kiểu vỏ O1/O2/O3/O4!)
      const rawPath = (Array.isArray(part.chutePath) && part.chutePath.length >= 2)
        ? part.chutePath
        : [
            { dx: -1650, dy: -450, dz: 3650 },
            { dx: -250, dy: -450, dz: 2350 },
            { dx: 1250, dy: 450, dz: 1050 }
          ];
      const ptsM = rawPath.map(pt => new THREE.Vector3(
        (Number(pt.dx) || 0) * MM_TO_M,
        Math.max(0.28, (Number(pt.dz) || 0) * MM_TO_M),
        (Number(pt.dy) || 0) * MM_TO_M
      ));

      // 1. Dựng từng đoạn ống 3D theo đúng mặt cắt O1 / O2 / O3 / O4
      for (let i = 0; i < ptsM.length - 1; i++) {
        addChuteSegment3D(g, ptsM[i], ptsM[i + 1], style, diamM);
        // Trụ thép đỡ trung gian cho đoạn vươn ngang dài >= 2.2m
        if (autoSupp) {
          const horizRun = Math.hypot(ptsM[i + 1].x - ptsM[i].x, ptsM[i + 1].z - ptsM[i].z);
          if (horizRun >= 2.2) {
            const mx = (ptsM[i].x + ptsM[i + 1].x) * 0.5;
            const my = (ptsM[i].y + ptsM[i + 1].y) * 0.5 - diamM * 0.44;
            const mz = (ptsM[i].z + ptsM[i + 1].z) * 0.5;
            const segYaw = -Math.atan2(ptsM[i + 1].z - ptsM[i].z, ptsM[i + 1].x - ptsM[i].x);
            addOutdoorSupportColumn(
              g, mx, my, mz, diamM, segYaw,
              style === 'outdoor_box' ? 'truss' : (style === 'outdoor_facade' ? 'bracket' : 'aframe')
            );
          }
        }
      }

      // 2. Dựng khớp co khuỷu (elbow) + trụ đỡ thép tại mọi điểm gãy khúc nội bộ
      for (let i = 1; i < ptsM.length - 1; i++) {
        const pt = ptsM[i];
        if (style === 'outdoor_box' || style === 'outdoor_canopy') {
          markShell(addBox(diamM * 1.12, diamM * 1.12, diamM * 1.12, pt.x, pt.y, pt.z, lib.galvFrame, '#94a3b8'));
          addBox(diamM * 1.18, diamM * 0.14, diamM * 1.18, pt.x, pt.y + diamM * 0.52, pt.z, lib.steelDark, '#334155');
        } else {
          markShell(addSphere(diamM * 1.08, pt.x, pt.y, pt.z, lib.inox, '#cbd5e1'));
        }
        if (autoSupp && pt.y >= 1.05) {
          const segYaw = -Math.atan2(ptsM[i + 1].z - ptsM[i].z, ptsM[i + 1].x - ptsM[i].x);
          addOutdoorSupportColumn(
            g, pt.x, pt.y - diamM * 0.45, pt.z, diamM, segYaw,
            style === 'outdoor_box' ? 'truss' : (style === 'outdoor_facade' ? 'bracket' : 'aframe')
          );
        }
      }

      // 3. Miệng nạp đầu trên (cổ xuyên tường chống mưa + mái hắt nước)
      const pFirst = ptsM[0];
      const pSecond = ptsM[1];
      const startYaw = -Math.atan2(pSecond.z - pFirst.z, pSecond.x - pFirst.x);
      if (!omitUpperIntakes) {
        const inGrp = new THREE.Group();
        inGrp.position.set(pFirst.x, pFirst.y, pFirst.z);
        inGrp.rotation.y = startYaw;
        addBox(0.14, diamM + 0.36, diamM + 0.36, -0.05, 0, 0, lib.steelDark, '#334155', inGrp);
        addBoxRot(0.68, 0.05, diamM + 0.42, 0.22, diamM * 0.56 + 0.12, 0, lib.canopyRoof, '#64748b', inGrp, 0, 0, -0.22);
        addBox(0.32, diamM * 0.86, diamM * 0.86, -0.18, 0.02, 0, lib.inox, '#cbd5e1', inGrp);
        g.add(inGrp);
      }

      // 4. Đầu xả dưới cùng + cổ cong chống mưa hắt + bãi thùng rác có mái che & cọc chống va
      const pLast = ptsM[ptsM.length - 1];
      const pPrev = ptsM[ptsM.length - 2];
      const endYaw = -Math.atan2(pLast.z - pPrev.z, pLast.x - pPrev.x);
      const outGrp = new THREE.Group();
      outGrp.position.set(pLast.x, 0, pLast.z);
      outGrp.rotation.y = endYaw + dischargeRad;
      const dropMouthY = Math.max(0.55, pLast.y);
      if (style === 'outdoor_box') {
        markShell(addBox(diamM * 0.96, 0.42, diamM * 0.96, 0, dropMouthY - 0.14, 0, lib.galvFrame, '#94a3b8', outGrp));
        addBox(diamM * 1.04, 0.07, diamM * 1.04, 0, dropMouthY - 0.32, 0, lib.hazard, '#eab308', outGrp);
      } else {
        markShell(addSphere(diamM * 1.04, 0, dropMouthY, 0, lib.inox, '#cbd5e1', outGrp));
        markShell(addCyl(diamM * 0.94, 0.42, 0.04, dropMouthY - 0.22, 0, lib.steelDark, '#475569', outGrp));
      }
      if (hasCatchBin) {
        addOutdoorBinBay(outGrp, 0.12, 0, 0, style === 'outdoor_canopy', style !== 'outdoor_box');
      } else if (autoSupp && dropMouthY > 0.65) {
        addOutdoorSupportColumn(outGrp, 0, dropMouthY - 0.25, 0, diamM, 0, 'aframe');
      }
      g.add(outGrp);

      // 5. Nút điều khiển 3D màu xanh ngọc (cho phép kéo sửa trực tiếp trên 3D khi chọn ống hoặc trong thẻ ảnh vẽ tuyến)
      const showNodes = Boolean(opts.showChuteNodes) || (isThumb && Boolean(part.isChuteDrawTool));
      if (showNodes) {
        const nodePickList = opts.chuteNodePickables || null;
        for (let i = 0; i < ptsM.length; i++) {
          const pt = ptsM[i];
          const nodeMesh = new THREE.Mesh(pool.unitSphere, lib.nodeCyan);
          const nd = isThumb ? 0.42 : 0.34;
          nodeMesh.scale.set(nd, nd, nd);
          nodeMesh.position.set(pt.x, pt.y + diamM * 0.56 + 0.14, pt.z);
          nodeMesh.castShadow = false;
          nodeMesh.receiveShadow = false;
          nodeMesh.userData.partId = partId;
          nodeMesh.userData.chuteNodeHandle = { partId, nodeIdx: i };
          g.add(nodeMesh);
          if (canPick && nodePickList) nodePickList.push(nodeMesh);
          // Tia gióng đứng nối nút xanh xuống thân ống
          addCyl(0.032, diamM * 0.56 + 0.12, pt.x, pt.y + (diamM * 0.56 + 0.12) * 0.5, pt.z, lib.nodeCyan, '#06b6d4');
        }
      }
      return g;
    }

    if (style === 'outdoor_round') {
      // O1: Ống trượt thép tròn ngoài trời (bích kín + trụ chữ A + mái che thùng skip xanh + cọc chống va)
      const topX = -L * 0.38;
      const botX = L * 0.24;
      const topY = totalH + 0.62;
      const botY = hasCatchBin ? 1.18 : 0.56;
      const pTop = new THREE.Vector3(topX, topY, 0);
      const pBot = new THREE.Vector3(botX, botY, 0);

      if (!omitUpperIntakes) {
        // Mặt bích xuyên tường chống thấm + mái hắt mưa trên đầu ống
        addBox(0.16, diamM + 0.44, diamM + 0.46, topX - 0.14, topY, 0, lib.steelDark, '#334155');
        addBox(0.32, diamM * 0.94, diamM * 0.94, topX - 0.02, topY, 0, lib.inox, '#cbd5e1');
        addBoxRot(0.76, 0.055, diamM + 0.56, topX + 0.16, topY + diamM * 0.58 + 0.14, 0, lib.canopyRoof, '#64748b', g, 0, 0, -0.24);
      }

      addChuteSegment3D(g, pTop, pBot, 'outdoor_round', diamM);

      if (autoSupp) {
        const supX = topX * 0.35 + botX * 0.65;
        const supY = topY * 0.35 + botY * 0.65 - diamM * 0.46;
        addOutdoorSupportColumn(g, supX, supY, 0, diamM, 0, 'aframe');
      }

      // Cổ cong xả đáy đổ thẳng vào thùng rác dưới mái che
      const outGrp = new THREE.Group();
      outGrp.position.set(botX, 0, 0);
      outGrp.rotation.y = dischargeRad;
      markShell(addSphere(diamM * 1.05, 0, botY, 0, lib.inox, '#cbd5e1', outGrp));
      markShell(addCyl(diamM * 0.92, 0.38, 0.06, botY - 0.22, 0, lib.steelDark, '#475569', outGrp));
      if (hasCatchBin) {
        addOutdoorBinBay(outGrp, 0.10, 0, 0, false, true);
      }
      g.add(outGrp);
    } else if (style === 'outdoor_box') {
      // O2: Ống hộp thép kín ngoài trời (cửa thăm chống kẹt + sàn thao tác lan can vàng + khung giàn thép hộp)
      const topX = -L * 0.36;
      const botX = L * 0.26;
      const topY = totalH + 0.56;
      const botY = hasCatchBin ? 1.12 : 0.54;
      const pTop = new THREE.Vector3(topX, topY, 0);
      const pBot = new THREE.Vector3(botX, botY, 0);

      if (!omitUpperIntakes) {
        // Sàn thao tác ngoài tường + lan can an toàn vàng + hộp nạp kín mưa
        addBox(1.18, 0.09, Math.max(1.38, W * 0.92), topX - 0.18, totalH - 0.02, 0, lib.steelTread, '#8f9aa8');
        addBoxRot(0.08, 0.08, 0.92, topX - 0.42, totalH - 0.38, -0.52, lib.steelDark, '#334155', g, 0, 0, 0.72);
        addBoxRot(0.08, 0.08, 0.92, topX - 0.42, totalH - 0.38, 0.52, lib.steelDark, '#334155', g, 0, 0, 0.72);
        addUpperGuard(g, topX - 0.18, totalH, 0, 1.12, Math.max(1.30, W * 0.88), lib.yellow, '#eab308', false);
        addBox(0.56, diamM + 0.22, diamM + 0.22, topX - 0.06, topY, 0, lib.galvFrame, '#94a3b8');
        addBox(0.08, diamM + 0.32, diamM + 0.32, topX - 0.34, topY, 0, lib.steelDark, '#334155');
      }

      addChuteSegment3D(g, pTop, pBot, 'outdoor_box', diamM);

      if (autoSupp) {
        const supX = topX * 0.42 + botX * 0.58;
        const supY = topY * 0.42 + botY * 0.58 - diamM * 0.48;
        addOutdoorSupportColumn(g, supX, supY, 0, diamM, 0, 'truss');
      }

      const outGrp = new THREE.Group();
      outGrp.position.set(botX, 0, 0);
      outGrp.rotation.y = dischargeRad;
      markShell(addBox(diamM * 0.96, 0.40, diamM * 0.96, 0.04, botY - 0.15, 0, lib.galvFrame, '#94a3b8', outGrp));
      addBox(diamM * 1.04, 0.075, diamM * 1.04, 0.04, botY - 0.34, 0, lib.hazard, '#eab308', outGrp);
      if (hasCatchBin) {
        addOutdoorBinBay(outGrp, 0.14, 0, 0, false, false);
      }
      g.add(outGrp);
    } else if (style === 'outdoor_canopy') {
      // O3: Máng trượt thép chữ U có mái vòm tôn cong che mưa + 2 khung cổng thép + thùng lưới ngoài trời
      const topX = -L * 0.38;
      const botX = L * 0.26;
      const topY = totalH + 0.44;
      const botY = hasCatchBin ? 1.04 : 0.46;
      const pTop = new THREE.Vector3(topX, topY, 0);
      const pBot = new THREE.Vector3(botX, botY, 0);

      if (!omitUpperIntakes) {
        addBox(0.18, diamM + 0.46, diamM + 0.46, topX - 0.12, topY + 0.14, 0, lib.steelDark, '#334155');
        addBox(0.36, 0.05, diamM, topX - 0.02, topY - diamM * 0.22, 0, lib.inox, '#cbd5e1');
      }

      addChuteSegment3D(g, pTop, pBot, 'outdoor_canopy', diamM);

      if (autoSupp) {
        const s1X = topX * 0.58 + botX * 0.42;
        const s1Y = topY * 0.58 + botY * 0.42 - diamM * 0.34;
        const s2X = topX * 0.18 + botX * 0.82;
        const s2Y = topY * 0.18 + botY * 0.82 - diamM * 0.34;
        addOutdoorSupportColumn(g, s1X, s1Y, 0, diamM, 0, 'aframe');
        addOutdoorSupportColumn(g, s2X, s2Y, 0, diamM, 0, 'aframe');
      }

      const outGrp = new THREE.Group();
      outGrp.position.set(botX, 0, 0);
      outGrp.rotation.y = dischargeRad;
      if (hasCatchBin) {
        addOutdoorBinBay(outGrp, 0.24, 0, 0, true, false);
      }
      g.add(outGrp);
    } else if (style === 'outdoor_facade') {
      // O4: Ống trượt thép tròn nghiêng áp sát mặt đứng tường đa tầng (gom nhánh nạp T2/T3 không lấn lối xe nâng)
      const pipeZ = 0.24;
      const topX = -L * 0.36;
      const botX = L * 0.30;
      const topY = totalH + 0.68;
      const botY = hasCatchBin ? 1.16 : 0.54;
      const pTop = new THREE.Vector3(topX, topY, pipeZ);
      const pBot = new THREE.Vector3(botX, botY, pipeZ);

      addChuteSegment3D(g, pTop, pBot, 'outdoor_round', diamM);

      // Tay công-xôn thép đỡ bắt dọc mặt ngoài vách tường
      if (autoSupp) {
        const brkCnt = Math.max(2, Math.floor(Math.hypot(botX - topX, topY - botY) / 1.8));
        for (let bi = 0; bi <= brkCnt; bi++) {
          const frac = bi / brkCnt;
          const bx = topX + (botX - topX) * frac;
          const by = topY + (botY - topY) * frac;
          addOutdoorSupportColumn(g, bx, by, pipeZ, diamM, 0, 'bracket');
        }
      }

      // Nhánh cửa nạp kín xuyên vào mặt trong tường tại TỪNG tầng đi qua (T2, T3...)
      if (!omitUpperIntakes) {
        for (const iy of intakeYs) {
          const tFrac = Math.max(0, Math.min(0.95, (topY - (iy + 0.72)) / Math.max(0.5, topY - botY)));
          const ix = topX + (botX - topX) * tFrac;
          const inGrp = new THREE.Group();
          inGrp.position.set(ix, iy + 0.72, pipeZ);
          inGrp.rotation.y = intakeRad;
          markShell(addSphere(diamM * 1.04, 0, 0, 0, lib.inox, '#cbd5e1', inGrp));
          markShell(addBoxRot(diamM * 0.88, diamM * 0.76, 0.62, 0, 0.14, -diamM * 0.48 - 0.18, lib.galvFrame, '#94a3b8', inGrp, 0.22, 0, 0));
          addBox(diamM + 0.18, diamM + 0.16, 0.08, 0, 0.20, -diamM * 0.5 - 0.44, lib.steelDark, '#334155', inGrp);
          addBox(diamM * 0.80, diamM * 0.62, 0.05, 0, 0.20, -diamM * 0.5 - 0.49, lib.yellow, '#eab308', inGrp);
          g.add(inGrp);
        }
      }

      // Cổ xả đáy cong đổ thẳng vào thùng rác có mái che áp sát tường
      const outGrp = new THREE.Group();
      outGrp.position.set(botX, 0, pipeZ);
      outGrp.rotation.y = dischargeRad;
      markShell(addSphere(diamM * 1.04, 0, botY, 0, lib.inox, '#cbd5e1', outGrp));
      markShell(addCyl(diamM * 0.90, 0.36, 0.04, botY - 0.22, 0, lib.steelDark, '#475569', outGrp));
      if (hasCatchBin) {
        addOutdoorBinBay(outGrp, 0.08, 0.12, 0, false, true);
      }
      g.add(outGrp);
    } else if (style === 'inclined_tube') {
      const topX = -L * 0.28;
      const botX = L * 0.24;
      const topMouthY = totalH - 0.10;
      const botMouthY = hasCatchBin ? 0.96 : 0.42;
      const dx = botX - topX;
      const dy = botMouthY - topMouthY;
      const tubeLen = Math.hypot(dx, dy);
      const midX = (topX + botX) * 0.5;
      const midY = (topMouthY + botMouthY) * 0.5;
      const tiltZ = Math.atan2(dx, -dy);
      const tubeD = part.chuteDiameterMm ? diamM : Math.min(0.58, Math.max(0.42, W * 0.46));

      if (!omitUpperIntakes) {
        const hopS = Math.max(0.72, tubeD + 0.28);
        addBox(hopS + 0.08, 0.08, hopS + 0.08, topX, totalH + 0.04, 0, lib.steelDark, '#475569');
        addBox(hopS, 0.42, hopS, topX, totalH + 0.28, 0, lib.galvFrame, '#94a3b8');
        addBox(hopS + 0.14, 0.24, hopS + 0.14, topX, totalH + 0.58, 0, lib.inox, '#cbd5e1');
        addBox(hopS + 0.02, 0.04, hopS + 0.02, topX, totalH + 0.70, 0, lib.gasket, '#1f2937');
        addUpperGuard(g, topX, totalH, 0, Math.max(1.18, hopS + 0.34), Math.max(Math.min(W, 1.18), hopS + 0.34), lib.galvFrame, '#94a3b8', true);
      }

      const tubeGrp = new THREE.Group();
      tubeGrp.position.set(midX, midY, 0);
      tubeGrp.rotation.z = tiltZ;
      markShell(addCyl(tubeD, tubeLen, 0, 0, 0, lib.inox, '#cbd5e1', tubeGrp));
      const collarCount = Math.max(2, Math.round(tubeLen / 1.35));
      for (let ci = 0; ci < collarCount; ci++) {
        const frac = (ci + 0.5) / collarCount - 0.5;
        addCyl(tubeD + 0.085, 0.11, 0, frac * tubeLen, 0, lib.yellow, '#eab308', tubeGrp);
      }
      g.add(tubeGrp);

      addCyl(0.065, Math.max(0.4, botMouthY), botX - 0.12, botMouthY * 0.5, -tubeD * 0.52, lib.steelDark, '#334155');
      addCyl(0.065, Math.max(0.4, botMouthY), botX - 0.12, botMouthY * 0.5, tubeD * 0.52, lib.steelDark, '#334155');

      if (hasCatchBin) {
        const binGrp = new THREE.Group();
        binGrp.position.set(botX + 0.14, 0, 0);
        binGrp.rotation.y = dischargeRad;
        addCatchBin(binGrp, 0, 0, 0.96, 0.76, 0.68, lib.hdpeCharcoal, '#374151', false);
        g.add(binGrp);
      }
    } else if (style === 'vertical_duct') {
      const ductW = part.chuteDiameterMm ? diamM : Math.min(0.66, Math.max(0.44, Math.min(L, W) * 0.52));
      const shaftBotY = hasCatchBin ? 1.12 : 0.62;
      const shaftTopY = omitUpperIntakes ? totalH : (totalH + 1.18);
      const shaftH = Math.max(0.8, shaftTopY - shaftBotY);

      markShell(addBox(ductW, shaftH, ductW, 0, shaftBotY + shaftH * 0.5, 0, lib.inox, '#d9e1e8'));
      if (!omitUpperIntakes) {
        addBox(ductW + 0.06, 0.07, ductW + 0.06, 0, shaftTopY + 0.03, 0, lib.aluSilver, '#94a3b8');
      }
      const flangeSteps = Math.max(2, Math.floor(shaftH / 1.2));
      for (let fi = 0; fi <= flangeSteps; fi++) {
        const fy = shaftBotY + (fi / flangeSteps) * shaftH;
        addBox(ductW + 0.085, 0.048, ductW + 0.085, 0, fy, 0, lib.galvFrame, '#94a3b8');
      }

      if (!omitUpperIntakes) {
        for (const iy of intakeYs) {
          const inGrp = new THREE.Group();
          inGrp.position.set(0, iy, 0);
          inGrp.rotation.y = intakeRad;
          addBox(ductW + 0.14, 0.07, ductW + 0.14, 0, 0.035, 0, lib.steelDark, '#475569', inGrp);
          const doorH = 0.56;
          addBoxRot(0.32, doorH, ductW * 0.84, ductW * 0.5 + 0.11, 0.86, 0, lib.aluSilver, '#cbd5e1', inGrp, 0, 0, -0.34);
          addBoxRot(0.05, doorH * 0.72, ductW * 0.66, ductW * 0.5 + 0.27, 0.90, 0, lib.inox, '#e2e8f0', inGrp, 0, 0, -0.34);
          addBox(0.04, 0.035, 0.24, ductW * 0.5 + 0.34, 1.06, 0, lib.aluDark, '#334155', inGrp);
          g.add(inGrp);
        }
      }

      const outGrp = new THREE.Group();
      outGrp.rotation.y = dischargeRad;
      markShell(addBoxRot(ductW * 0.94, 0.56, ductW * 0.94, 0.14, shaftBotY - 0.16, 0, lib.inox, '#cbd5e1', outGrp, 0, 0, 0.42));
      markShell(addBox(ductW * 0.92, 0.26, ductW * 0.92, 0.34, shaftBotY - 0.38, 0, lib.aluSilver, '#cbd5e1', outGrp));
      if (hasCatchBin) {
        addCatchBin(outGrp, 0.36, 0, 0.82, 0.74, 0.60, lib.panelGray, '#cbd5e1', false);
      }
      g.add(outGrp);
    } else if (style === 'open_u_trough') {
      const topX = -L * 0.30;
      const botX = L * 0.22;
      const topY = totalH + 0.04;
      const botY = hasCatchBin ? 1.02 : 0.40;
      const dx = botX - topX;
      const dy = botY - topY;
      const slideLen = Math.hypot(dx, dy);
      const midX = (topX + botX) * 0.5;
      const midY = (topY + botY) * 0.5;
      const pitchZ = Math.atan2(dy, dx);
      const troughW = part.chuteDiameterMm ? diamM : Math.min(0.86, Math.max(0.56, W * 0.58));
      const sideH = 0.26;

      if (!omitUpperIntakes) {
        addUpperGuard(g, topX - 0.16, totalH, 0, 0.96, Math.min(W, troughW + 0.36), lib.yellow, '#eab308', true);
      }

      const uGrp = new THREE.Group();
      uGrp.position.set(midX, midY, 0);
      uGrp.rotation.z = pitchZ;
      addBox(slideLen, 0.045, troughW, 0, 0, 0, lib.inox, '#e2e8f0', uGrp);
      markShell(addBox(slideLen, sideH, 0.042, 0, sideH * 0.5, -troughW * 0.5 + 0.021, lib.aluSilver, '#cbd5e1', uGrp));
      markShell(addBox(slideLen, sideH, 0.042, 0, sideH * 0.5, troughW * 0.5 - 0.021, lib.aluSilver, '#cbd5e1', uGrp));
      addBox(slideLen, 0.032, 0.068, 0, sideH + 0.01, -troughW * 0.5 + 0.021, lib.inox, '#f1f5f9', uGrp);
      addBox(slideLen, 0.032, 0.068, 0, sideH + 0.01, troughW * 0.5 - 0.021, lib.inox, '#f1f5f9', uGrp);
      g.add(uGrp);

      addBox(0.36, 0.045, troughW, botX + 0.16, botY - 0.02, 0, lib.inox, '#e2e8f0');
      addBox(0.36, sideH * 0.9, 0.04, botX + 0.16, botY + sideH * 0.42, -troughW * 0.5 + 0.02, lib.aluSilver, '#cbd5e1');
      addBox(0.36, sideH * 0.9, 0.04, botX + 0.16, botY + sideH * 0.42, troughW * 0.5 - 0.02, lib.aluSilver, '#cbd5e1');
      addCyl(0.055, Math.max(0.4, botY), botX, botY * 0.5, -troughW * 0.48, lib.steelDark, '#334155');
      addCyl(0.055, Math.max(0.4, botY), botX, botY * 0.5, troughW * 0.48, lib.steelDark, '#334155');

      if (hasCatchBin) {
        const cageGrp = new THREE.Group();
        cageGrp.position.set(botX + 0.42, 0, 0);
        cageGrp.rotation.y = dischargeRad;
        addCatchBin(cageGrp, 0, 0, 1.02, 0.88, 0.82, lib.wireMesh, '#64748b', true);
        g.add(cageGrp);
      }
    } else if (style === 'spiral_chute') {
      const outerR = part.chuteDiameterMm
        ? Math.max(0.55, Math.min(1.18, 0.22 + diamM))
        : Math.min(0.86, Math.max(0.58, Math.min(L, W) * 0.43));
      const coreR = 0.12;
      const troughRadialW = outerR - coreR;
      const midR = coreR + troughRadialW * 0.5;
      const botY = hasCatchBin ? 0.96 : 0.35;
      const spiralH = Math.max(0.8, totalH - botY);
      const turns = Math.max(1.15, (spiralH / 3.6) * 1.35);
      const steps = Math.min(64, Math.max(20, Math.round(turns * 18)));
      const dTheta = (turns * Math.PI * 2) / steps;
      const dY = spiralH / steps;
      const arcLen = Math.hypot(midR * dTheta, dY) * 1.18;
      const slopeAng = Math.atan2(dY, midR * dTheta);

      const corePoleH = omitUpperIntakes ? totalH : (totalH + 1.02);
      addCyl(coreR * 2, corePoleH, 0, corePoleH * 0.5, 0, lib.galvFrame, '#94a3b8');
      addCyl(coreR * 3.6, 0.045, 0, 0.022, 0, lib.steelDark, '#334155');

      for (let i = 0; i <= steps; i++) {
        const ang = dischargeRad + i * dTheta;
        const y = botY + i * dY;
        const seg = new THREE.Group();
        seg.position.set(Math.cos(ang) * midR, y, Math.sin(ang) * midR);
        seg.rotation.y = -ang;
        addBoxRot(troughRadialW, 0.036, arcLen, 0, 0, 0, lib.inox, '#e2e8f0', seg, slopeAng, 0, 0.08);
        markShell(addBoxRot(0.034, 0.28, arcLen * 1.06, troughRadialW * 0.5 - 0.017, 0.14, 0, lib.aluSilver, '#cbd5e1', seg, slopeAng, 0, 0));
        g.add(seg);
      }

      if (!omitUpperIntakes) {
        const topGuardGrp = new THREE.Group();
        topGuardGrp.rotation.y = intakeRad;
        addUpperGuard(topGuardGrp, 0, totalH, 0, outerR * 1.95, outerR * 1.95, lib.galvFrame, '#94a3b8', true);
        g.add(topGuardGrp);
      }

      if (hasCatchBin) {
        const binGrp = new THREE.Group();
        binGrp.rotation.y = dischargeRad;
        addCatchBin(binGrp, midR + 0.16, 0.36, 0.86, 0.72, 0.68, lib.panelGray, '#cbd5e1', false);
        g.add(binGrp);
      }
    } else if (style === 'modular_hdpe') {
      const segBotY = hasCatchBin ? 0.92 : 0.32;
      const spanH = Math.max(0.8, totalH - segBotY);
      const segCount = Math.max(3, Math.round(spanH / 0.76));
      const segH = spanH / segCount;
      const topD = part.chuteDiameterMm ? diamM : Math.min(0.68, Math.max(0.48, Math.min(L, W) * 0.46));

      for (let si = 0; si < segCount; si++) {
        const sy = segBotY + (si + 0.5) * segH;
        const isYel = si % 2 === 0;
        const mBody = isYel ? lib.hdpeYellow : lib.hdpeCharcoal;
        const hHex = isYel ? '#eab308' : '#374151';
        markShell(addCyl(topD * 0.86, segH * 0.94, 0, sy, 0, mBody, hHex));
        markShell(addCyl(topD * 0.98, 0.095, 0, sy + segH * 0.36, 0, mBody, hHex));
        addCyl(topD * 0.91, 0.032, 0, sy - segH * 0.08, 0, lib.steelDark, '#1f2937');
      }

      addCyl(0.026, spanH + 0.35, -topD * 0.54, segBotY + spanH * 0.5 + 0.15, 0, lib.steelDark, '#334155');
      addCyl(0.026, spanH + 0.35, topD * 0.54, segBotY + spanH * 0.5 + 0.15, 0, lib.steelDark, '#334155');

      if (!omitUpperIntakes) {
        for (const iy of intakeYs) {
          const hopGrp = new THREE.Group();
          hopGrp.position.set(0, iy, 0);
          hopGrp.rotation.y = intakeRad;
          const fw = Math.min(1.06, Math.max(0.86, L * 0.78));
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              addBox(0.055, 0.72, 0.055, sx * fw * 0.44, 0.36, sz * fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
            }
          }
          addBox(fw, 0.055, 0.055, 0, 0.72, -fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
          addBox(fw, 0.055, 0.055, 0, 0.72, fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
          addBox(0.055, 0.055, fw, -fw * 0.44, 0.72, 0, lib.galvFrame, '#64748b', hopGrp);
          addBox(0.055, 0.055, fw, fw * 0.44, 0.72, 0, lib.galvFrame, '#64748b', hopGrp);
          addBox(0.76, 0.36, 0.76, 0, 0.62, 0, lib.hdpeYellow, '#eab308', hopGrp);
          addBox(0.96, 0.24, 0.96, 0, 0.88, 0, lib.hdpeYellow, '#eab308', hopGrp);
          addBox(0.82, 0.04, 0.82, 0, 1.00, 0, lib.gasket, '#1f2937', hopGrp);
          g.add(hopGrp);
        }
      }

      if (hasCatchBin) {
        const binGrp = new THREE.Group();
        binGrp.rotation.y = dischargeRad;
        addCatchBin(binGrp, 0, 0, 1.12, 0.84, 0.72, lib.hdpeCharcoal, '#374151', false);
        g.add(binGrp);
      }
    } else if (style === 'dual_sorted') {
      const ductW = part.chuteDiameterMm
        ? Math.max(0.30, Math.min(0.64, diamM * 0.72))
        : Math.min(0.48, Math.max(0.36, Math.min(0.46, Math.max(0.32, L * 0.24)) * 1.15));
      const sepX = Math.max(ductW * 0.62, Math.min(0.66, L * 0.24));
      const shaftBotY = hasCatchBin ? 0.92 : 0.38;
      const shaftTopY = omitUpperIntakes ? totalH : (totalH + 1.12);
      const shaftH = Math.max(0.8, shaftTopY - shaftBotY);

      const pairSpecs = [
        { ox: -sepX, accentMat: lib.binGreen, accentHex: '#2f8548', bodyMat: lib.whiteCoat, bodyHex: '#f1f5f9' },
        { ox: sepX, accentMat: lib.binAmber, accentHex: '#c2863a', bodyMat: lib.panelGray, bodyHex: '#cbd5e1' }
      ];

      for (const sp of pairSpecs) {
        markShell(addBox(ductW, shaftH, ductW, sp.ox, shaftBotY + shaftH * 0.5, 0, sp.bodyMat, sp.bodyHex));
        if (!omitUpperIntakes) {
          addBox(ductW + 0.06, 0.055, ductW + 0.06, sp.ox, shaftTopY + 0.02, 0, lib.aluSilver, '#94a3b8');
        }
        markShell(addBox(ductW * 0.78, 0.22, ductW * 0.78, sp.ox, shaftBotY - 0.10, 0, lib.aluSilver, '#cbd5e1'));
        if (!omitUpperIntakes) {
          for (const iy of intakeYs) {
            const inGrp = new THREE.Group();
            inGrp.position.set(sp.ox, iy, 0);
            inGrp.rotation.y = intakeRad;
            addBox(ductW + 0.10, 0.06, ductW + 0.10, 0, 0.03, 0, lib.steelDark, '#475569', inGrp);
            addBox(ductW * 0.94, 0.92, ductW + 0.18, 0, 0.52, 0.07, sp.bodyMat, sp.bodyHex, inGrp);
            addBoxRot(ductW * 0.74, 0.44, 0.045, 0, 0.78, ductW * 0.5 + 0.16, sp.accentMat, sp.accentHex, inGrp, -0.32, 0, 0);
            addBox(0.18, 0.032, 0.045, 0, 0.92, ductW * 0.5 + 0.24, lib.aluDark, '#334155', inGrp);
            g.add(inGrp);
          }
        }
        if (hasCatchBin) {
          const binGrp = new THREE.Group();
          binGrp.position.set(sp.ox, 0, 0);
          binGrp.rotation.y = dischargeRad;
          addCatchBin(binGrp, 0, 0, 0.68, 0.66, 0.64, sp.accentMat, sp.accentHex, false);
          g.add(binGrp);
        }
      }
      addBox(sepX * 2 + ductW, 0.06, 0.08, 0, shaftBotY + shaftH * 0.5, 0, lib.steelDark, '#475569');
    } else {
      // C7: Ống xả rác áp mặt ngoài tường (exterior_wall)
      const ductW = part.chuteDiameterMm ? diamM : Math.min(0.62, Math.max(0.46, Math.min(L, W) * 0.48));
      const shaftZ = 0.22;
      const wallPlaneZ = -0.26;
      const shaftBotY = hasCatchBin ? 1.08 : 0.48;
      const shaftTopY = omitUpperIntakes ? totalH : (totalH + 1.32);
      const shaftH = Math.max(0.9, shaftTopY - shaftBotY);

      markShell(addBox(ductW, shaftH, ductW, 0, shaftBotY + shaftH * 0.5, shaftZ, lib.galvFrame, '#94a3b8'));
      const bandSteps = Math.max(2, Math.floor(shaftH / 1.4));
      for (let bi = 0; bi <= bandSteps; bi++) {
        const by = shaftBotY + (bi / bandSteps) * shaftH;
        addBox(ductW + 0.08, 0.055, ductW + 0.08, 0, by, shaftZ, lib.steelDark, '#3b4654');
        const brLen = Math.max(0.18, shaftZ - ductW * 0.5 - wallPlaneZ);
        addBox(0.06, 0.075, brLen + 0.08, -ductW * 0.42, by, wallPlaneZ + brLen * 0.5, lib.steelDark, '#334155');
        addBox(0.06, 0.075, brLen + 0.08, ductW * 0.42, by, wallPlaneZ + brLen * 0.5, lib.steelDark, '#334155');
        addBox(ductW + 0.22, 0.16, 0.036, 0, by, wallPlaneZ, lib.steelDark, '#334155');
      }
      if (!omitUpperIntakes) {
        addBoxRot(ductW + 0.24, 0.055, ductW + 0.28, 0, shaftTopY + 0.16, shaftZ, lib.steelDark, '#334155', g, 0.18, 0, 0);
        addCyl(0.04, 0.18, -ductW * 0.36, shaftTopY + 0.06, shaftZ - ductW * 0.32, lib.galvFrame, '#94a3b8');
        addCyl(0.04, 0.18, ductW * 0.36, shaftTopY + 0.06, shaftZ - ductW * 0.32, lib.galvFrame, '#94a3b8');
        addCyl(0.04, 0.18, -ductW * 0.36, shaftTopY + 0.06, shaftZ + ductW * 0.32, lib.galvFrame, '#94a3b8');
        addCyl(0.04, 0.18, ductW * 0.36, shaftTopY + 0.06, shaftZ + ductW * 0.32, lib.galvFrame, '#94a3b8');

        for (const iy of intakeYs) {
          const inGrp = new THREE.Group();
          inGrp.position.set(0, iy, shaftZ);
          inGrp.rotation.y = intakeRad;
          addBoxRot(ductW * 0.86, 0.46, 0.58, 0, 0.86, -ductW * 0.5 - 0.20, lib.inox, '#cbd5e1', inGrp, 0.26, 0, 0);
          addBox(ductW * 0.96, 0.60, 0.06, 0, 0.94, -ductW * 0.5 - 0.46, lib.yellow, '#eab308', inGrp);
          addBox(ductW * 0.78, 0.44, 0.05, 0, 0.94, -ductW * 0.5 - 0.50, lib.aluSilver, '#e2e8f0', inGrp);
          addBox(0.22, 0.032, 0.045, 0, 1.06, -ductW * 0.5 - 0.55, lib.aluDark, '#334155', inGrp);
          g.add(inGrp);
        }
      }

      const outGrp = new THREE.Group();
      outGrp.position.set(0, 0, shaftZ);
      outGrp.rotation.y = dischargeRad;
      markShell(addBoxRot(ductW * 0.92, 0.54, ductW * 0.92, 0, shaftBotY - 0.14, 0.16, lib.galvFrame, '#94a3b8', outGrp, -0.40, 0, 0));
      markShell(addBox(ductW * 0.88, 0.24, ductW * 0.88, 0, shaftBotY - 0.36, 0.32, lib.steelDark, '#475569', outGrp));
      if (hasCatchBin) {
        addCatchBin(outGrp, 0, 0.36, 1.08, 0.86, 0.72, lib.hdpeCharcoal, '#374151', false);
      }
      g.add(outGrp);
    }

    return g;
  }

  return g;
}

/**
 * Dựng cụm miệng nạp rác / lan can tầng trên (local Y = 0 tại mặt sàn tầng đích)
 * cho Cầu trượt / Ống xả rác đa tầng (C1–C7) để hiển thị rõ nét & tương tác trực tiếp ngay tại Tầng 2/3/4
 * ngay cả khi tầng dưới bị ẩn, làm mờ X-Ray hoặc tách lớp trong Floor Picker.
 */
export function buildTrashChuteUpperIntakeMesh(THREE, part, opts = {}) {
  const pool = _getArchPool(THREE);
  const tex = getStudioPbrTextures(THREE);
  const state = opts.state || 'full';
  const canPick = Boolean(opts.canPick);
  const pickList = opts.pickables || null;
  const customGetMat = typeof opts.getMat === 'function' ? opts.getMat : null;
  const partId = part?.id || '__chute_portal__';
  const isTop = opts.isTop !== false;
  const lib = _buildArchMaterials(THREE, pool, tex, false);

  const g = new THREE.Group();
  const resolveMat = (matObj, fallbackHex) => {
    if (customGetMat && state !== 'full') {
      return customGetMat(fallbackHex || '#94a3b8', state, Boolean(opts.isSel), matObj?.transparent ? (matObj.opacity ?? 0.45) : 1);
    }
    if (opts.isSel && customGetMat && !matObj?.transparent) {
      return customGetMat(fallbackHex || '#38bdf8', 'full', true, 1);
    }
    return matObj;
  };
  const addBox = (sx, sy, sz, px, py, pz, matObj, fallbackHex, target = g, rotZ = 0, cast = true) => {
    const m = new THREE.Mesh(pool.unitBox, resolveMat(matObj, fallbackHex));
    m.scale.set(Math.max(0.004, sx), Math.max(0.004, sy), Math.max(0.004, sz));
    m.position.set(px, py, pz);
    if (rotZ) m.rotation.z = rotZ;
    m.castShadow = cast && state === 'full';
    m.receiveShadow = state === 'full';
    m.userData.partId = partId;
    if (canPick && pickList) pickList.push(m);
    target.add(m);
    return m;
  };
  const addBoxRot = (sx, sy, sz, px, py, pz, matObj, fallbackHex, target = g, rx = 0, ry = 0, rz = 0, cast = true) => {
    const m = addBox(sx, sy, sz, px, py, pz, matObj, fallbackHex, target, rz, cast);
    if (rx) m.rotation.x = rx;
    if (ry) m.rotation.y = ry;
    return m;
  };
  const addCyl = (diam, len, px, py, pz, matObj, fallbackHex, target = g, rotZ = 0, cast = true) => {
    const m = new THREE.Mesh(pool.unitCyl, resolveMat(matObj, fallbackHex));
    m.scale.set(Math.max(0.004, diam), Math.max(0.004, len), Math.max(0.004, diam));
    m.position.set(px, py, pz);
    if (rotZ) m.rotation.z = rotZ;
    m.castShadow = cast && state === 'full';
    m.receiveShadow = state === 'full';
    m.userData.partId = partId;
    if (canPick && pickList) pickList.push(m);
    target.add(m);
    return m;
  };
  const addUpperGuard = (parent, cx, cz, gx, gz, railMat, railHex, openPlusX = true) => {
    const rh = 0.96;
    const postT = 0.036;
    const halfX = gx * 0.5;
    const halfZ = gz * 0.5;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addCyl(postT, rh, cx + sx * halfX, rh * 0.5, cz + sz * halfZ, railMat, railHex, parent);
      }
    }
    for (const barY of [rh, rh * 0.52]) {
      addBox(gx, 0.034, 0.034, cx, barY, cz - halfZ, railMat, railHex, parent);
      addBox(gx, 0.034, 0.034, cx, barY, cz + halfZ, railMat, railHex, parent);
      addBox(0.034, 0.034, gz, cx - halfX, barY, cz, railMat, railHex, parent);
      if (!openPlusX) {
        addBox(0.034, 0.034, gz, cx + halfX, barY, cz, railMat, railHex, parent);
      }
    }
  };

  const style = part?.chuteStyle || 'inclined_tube';
  const L = Math.max(0.7, (Number(part?.l) || 1400) * MM_TO_M);
  const W = Math.max(0.7, (Number(part?.w) || 1200) * MM_TO_M);
  const intakeRad = -degToRad(Number(part?.intakeDirDeg) || 0);
  const diamM = Math.max(0.35, Math.min(1.20, (Number(part?.chuteDiameterMm) || 600) * MM_TO_M));

  if (Array.isArray(part?.chutePath) && part.chutePath.length >= 2) {
    // Miệng nạp tầng trên đặt đúng điểm đầu tuyến ống vẽ nét (chutePath[0])
    const p0 = part.chutePath[0];
    const p1 = part.chutePath[1];
    const px = (Number(p0.dx) || 0) * MM_TO_M;
    const pz = (Number(p0.dy) || 0) * MM_TO_M;
    const startYaw = -Math.atan2((Number(p1.dy) || 0) - (Number(p0.dy) || 0), (Number(p1.dx) || 0) - (Number(p0.dx) || 0));
    const inGrp = new THREE.Group();
    inGrp.position.set(px, 0, pz);
    inGrp.rotation.y = startYaw;
    addBox(0.14, diamM + 0.36, diamM + 0.36, -0.05, 0.72, 0, lib.steelDark, '#334155', inGrp);
    addBoxRot(0.68, 0.05, diamM + 0.42, 0.22, 0.72 + diamM * 0.56 + 0.12, 0, lib.canopyRoof, '#64748b', inGrp, 0, 0, -0.22);
    addBox(0.36, diamM * 0.86, diamM * 0.86, -0.18, 0.72, 0, lib.inox, '#cbd5e1', inGrp);
    addBox(0.06, diamM * 0.62, diamM * 0.72, -0.37, 0.74, 0, lib.yellow, '#eab308', inGrp);
    g.add(inGrp);
    return g;
  }

  if (style === 'outdoor_round' || style === 'outdoor_box' || style === 'outdoor_canopy') {
    const topX = style === 'outdoor_box' ? -L * 0.36 : -L * 0.38;
    if (style === 'outdoor_box') {
      addBox(1.18, 0.09, Math.max(1.38, W * 0.92), topX - 0.18, -0.02, 0, lib.steelTread, '#8f9aa8');
      addUpperGuard(g, topX - 0.18, 0, 1.12, Math.max(1.30, W * 0.88), lib.yellow, '#eab308', false);
      addBox(0.56, diamM + 0.22, diamM + 0.22, topX - 0.06, 0.56, 0, lib.galvFrame, '#94a3b8');
      addBox(0.08, diamM + 0.32, diamM + 0.32, topX - 0.34, 0.56, 0, lib.steelDark, '#334155');
    } else if (style === 'outdoor_canopy') {
      addBox(0.18, diamM + 0.46, diamM + 0.46, topX - 0.12, 0.58, 0, lib.steelDark, '#334155');
      addBox(0.36, 0.05, diamM, topX - 0.02, 0.22, 0, lib.inox, '#cbd5e1');
      addBox(0.06, diamM * 0.64, diamM * 0.76, topX - 0.22, 0.58, 0, lib.yellow, '#eab308');
    } else {
      addBox(0.16, diamM + 0.44, diamM + 0.46, topX - 0.14, 0.62, 0, lib.steelDark, '#334155');
      addBox(0.32, diamM * 0.94, diamM * 0.94, topX - 0.02, 0.62, 0, lib.inox, '#cbd5e1');
      addBoxRot(0.76, 0.055, diamM + 0.56, topX + 0.16, 0.62 + diamM * 0.58 + 0.14, 0, lib.canopyRoof, '#64748b', g, 0, 0, -0.24);
    }
    return g;
  }

  if (style === 'outdoor_facade') {
    const pipeZ = 0.24;
    const topX = -L * 0.36;
    const botX = L * 0.30;
    const tFrac = isTop ? 0 : 0.42;
    const ix = topX + (botX - topX) * tFrac;
    const inGrp = new THREE.Group();
    inGrp.position.set(ix, 0.72, pipeZ);
    inGrp.rotation.y = intakeRad;
    addBoxRot(diamM * 0.88, diamM * 0.76, 0.62, 0, 0.14, -diamM * 0.48 - 0.18, lib.galvFrame, '#94a3b8', inGrp, 0.22, 0, 0);
    addBox(diamM + 0.18, diamM + 0.16, 0.08, 0, 0.20, -diamM * 0.5 - 0.44, lib.steelDark, '#334155', inGrp);
    addBox(diamM * 0.80, diamM * 0.62, 0.05, 0, 0.20, -diamM * 0.5 - 0.49, lib.yellow, '#eab308', inGrp);
    g.add(inGrp);
    return g;
  }

  if (style === 'inclined_tube') {
    const topX = -L * 0.28;
    const hopS = part?.chuteDiameterMm ? Math.max(0.72, diamM + 0.28) : 0.76;
    addBox(hopS + 0.08, 0.08, hopS + 0.08, topX, 0.04, 0, lib.steelDark, '#475569');
    if (isTop) {
      addBox(hopS, 0.42, hopS, topX, 0.28, 0, lib.galvFrame, '#94a3b8');
      addBox(hopS + 0.14, 0.24, hopS + 0.14, topX, 0.58, 0, lib.inox, '#cbd5e1');
      addBox(hopS + 0.02, 0.04, hopS + 0.02, topX, 0.70, 0, lib.gasket, '#1f2937');
    }
    addUpperGuard(g, topX, 0, Math.max(1.18, hopS + 0.34), Math.max(Math.min(W, 1.18), hopS + 0.34), lib.galvFrame, '#94a3b8', isTop);
  } else if (style === 'vertical_duct') {
    const ductW = part?.chuteDiameterMm ? diamM : Math.min(0.66, Math.max(0.44, Math.min(L, W) * 0.52));
    const stubH = isTop ? 1.18 : 1.08;
    addBox(ductW, stubH, ductW, 0, stubH * 0.5, 0, lib.inox, '#d9e1e8');
    if (isTop) {
      addBox(ductW + 0.06, 0.07, ductW + 0.06, 0, stubH + 0.03, 0, lib.aluSilver, '#94a3b8');
    }
    const inGrp = new THREE.Group();
    inGrp.rotation.y = intakeRad;
    addBox(ductW + 0.14, 0.07, ductW + 0.14, 0, 0.035, 0, lib.steelDark, '#475569', inGrp);
    const doorH = 0.56;
    addBoxRot(0.32, doorH, ductW * 0.84, ductW * 0.5 + 0.11, 0.86, 0, lib.aluSilver, '#cbd5e1', inGrp, 0, 0, -0.34);
    addBoxRot(0.05, doorH * 0.72, ductW * 0.66, ductW * 0.5 + 0.27, 0.90, 0, lib.inox, '#e2e8f0', inGrp, 0, 0, -0.34);
    addBox(0.04, 0.035, 0.24, ductW * 0.5 + 0.34, 1.06, 0, lib.aluDark, '#334155', inGrp);
    g.add(inGrp);
  } else if (style === 'open_u_trough') {
    const topX = -L * 0.30;
    const troughW = part?.chuteDiameterMm ? diamM : Math.min(0.86, Math.max(0.56, W * 0.58));
    addBox(0.46, 0.055, troughW + 0.12, topX, 0.028, 0, lib.steelDark, '#475569');
    if (isTop) {
      addBox(0.34, 0.24, 0.042, topX, 0.15, -troughW * 0.5 + 0.021, lib.aluSilver, '#cbd5e1');
      addBox(0.34, 0.24, 0.042, topX, 0.15, troughW * 0.5 - 0.021, lib.aluSilver, '#cbd5e1');
    }
    addUpperGuard(g, topX - 0.16, 0, 0.96, Math.min(W, troughW + 0.36), lib.yellow, '#eab308', isTop);
  } else if (style === 'spiral_chute') {
    const outerR = part?.chuteDiameterMm
      ? Math.max(0.55, Math.min(1.18, 0.22 + diamM))
      : Math.min(0.86, Math.max(0.58, Math.min(L, W) * 0.43));
    const coreR = 0.12;
    if (isTop) {
      addCyl(coreR * 2, 1.02, 0, 0.51, 0, lib.galvFrame, '#94a3b8');
      addCyl(coreR * 2.4, 0.06, 0, 1.02, 0, lib.steelDark, '#334155');
    }
    const topGuardGrp = new THREE.Group();
    topGuardGrp.rotation.y = intakeRad;
    addBox(outerR * 1.98, 0.045, 0.08, 0, 0.022, -outerR * 0.97, lib.steelDark, '#475569', topGuardGrp);
    addBox(outerR * 1.98, 0.045, 0.08, 0, 0.022, outerR * 0.97, lib.steelDark, '#475569', topGuardGrp);
    addBox(0.08, 0.045, outerR * 1.98, -outerR * 0.97, 0.022, 0, lib.steelDark, '#475569', topGuardGrp);
    addUpperGuard(topGuardGrp, 0, 0, outerR * 1.95, outerR * 1.95, lib.galvFrame, '#94a3b8', isTop);
    g.add(topGuardGrp);
  } else if (style === 'modular_hdpe') {
    const hopGrp = new THREE.Group();
    hopGrp.rotation.y = intakeRad;
    const fw = Math.min(1.06, Math.max(0.86, L * 0.78));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(0.055, 0.72, 0.055, sx * fw * 0.44, 0.36, sz * fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
      }
    }
    addBox(fw, 0.055, 0.055, 0, 0.72, -fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
    addBox(fw, 0.055, 0.055, 0, 0.72, fw * 0.44, lib.galvFrame, '#64748b', hopGrp);
    addBox(0.055, 0.055, fw, -fw * 0.44, 0.72, 0, lib.galvFrame, '#64748b', hopGrp);
    addBox(0.055, 0.055, fw, fw * 0.44, 0.72, 0, lib.galvFrame, '#64748b', hopGrp);
    addBox(0.76, 0.36, 0.76, 0, 0.62, 0, lib.hdpeYellow, '#eab308', hopGrp);
    addBox(0.96, 0.24, 0.96, 0, 0.88, 0, lib.hdpeYellow, '#eab308', hopGrp);
    addBox(0.82, 0.04, 0.82, 0, 1.00, 0, lib.gasket, '#1f2937', hopGrp);
    g.add(hopGrp);
  } else if (style === 'dual_sorted') {
    const sepX = Math.min(0.46, Math.max(0.32, L * 0.24));
    const ductW = Math.min(0.48, Math.max(0.36, sepX * 1.15));
    const stubH = isTop ? 1.12 : 1.04;
    const pairSpecs = [
      { ox: -sepX, accentMat: lib.binGreen, accentHex: '#2f8548', bodyMat: lib.whiteCoat, bodyHex: '#f1f5f9' },
      { ox: sepX, accentMat: lib.binAmber, accentHex: '#c2863a', bodyMat: lib.panelGray, bodyHex: '#cbd5e1' }
    ];
    for (const sp of pairSpecs) {
      addBox(ductW, stubH, ductW, sp.ox, stubH * 0.5, 0, sp.bodyMat, sp.bodyHex);
      if (isTop) {
        addBox(ductW + 0.06, 0.055, ductW + 0.06, sp.ox, stubH + 0.02, 0, lib.aluSilver, '#94a3b8');
      }
      const inGrp = new THREE.Group();
      inGrp.position.set(sp.ox, 0, 0);
      inGrp.rotation.y = intakeRad;
      addBox(ductW + 0.10, 0.06, ductW + 0.10, 0, 0.03, 0, lib.steelDark, '#475569', inGrp);
      addBox(ductW * 0.94, 0.92, ductW + 0.18, 0, 0.52, 0.07, sp.bodyMat, sp.bodyHex, inGrp);
      addBoxRot(ductW * 0.74, 0.44, 0.045, 0, 0.78, ductW * 0.5 + 0.16, sp.accentMat, sp.accentHex, inGrp, -0.32, 0, 0);
      addBox(0.18, 0.032, 0.045, 0, 0.92, ductW * 0.5 + 0.24, lib.aluDark, '#334155', inGrp);
      g.add(inGrp);
    }
  } else {
    // C7: Ống xả rác áp mặt ngoài tường (exterior_wall)
    const ductW = Math.min(0.62, Math.max(0.46, Math.min(L, W) * 0.48));
    const shaftZ = 0.22;
    const wallPlaneZ = -0.26;
    const stubH = isTop ? 1.32 : 1.20;
    addBox(ductW, stubH, ductW, 0, stubH * 0.5, shaftZ, lib.galvFrame, '#94a3b8');
    const brLen = Math.max(0.18, shaftZ - ductW * 0.5 - wallPlaneZ);
    addBox(ductW + 0.08, 0.055, ductW + 0.08, 0, 0.58, shaftZ, lib.steelDark, '#3b4654');
    addBox(0.06, 0.075, brLen + 0.08, -ductW * 0.42, 0.58, wallPlaneZ + brLen * 0.5, lib.steelDark, '#334155');
    addBox(0.06, 0.075, brLen + 0.08, ductW * 0.42, 0.58, wallPlaneZ + brLen * 0.5, lib.steelDark, '#334155');
    addBox(ductW + 0.22, 0.16, 0.036, 0, 0.58, wallPlaneZ, lib.steelDark, '#334155');
    if (isTop) {
      addBoxRot(ductW + 0.24, 0.055, ductW + 0.28, 0, stubH + 0.16, shaftZ, lib.steelDark, '#334155', g, 0.18, 0, 0);
      addCyl(0.04, 0.18, -ductW * 0.36, stubH + 0.06, shaftZ - ductW * 0.32, lib.galvFrame, '#94a3b8');
      addCyl(0.04, 0.18, ductW * 0.36, stubH + 0.06, shaftZ - ductW * 0.32, lib.galvFrame, '#94a3b8');
      addCyl(0.04, 0.18, -ductW * 0.36, stubH + 0.06, shaftZ + ductW * 0.32, lib.galvFrame, '#94a3b8');
      addCyl(0.04, 0.18, ductW * 0.36, stubH + 0.06, shaftZ + ductW * 0.32, lib.galvFrame, '#94a3b8');
    }
    const inGrp = new THREE.Group();
    inGrp.position.set(0, 0, shaftZ);
    inGrp.rotation.y = intakeRad;
    addBoxRot(ductW * 0.86, 0.46, 0.58, 0, 0.86, -ductW * 0.5 - 0.20, lib.inox, '#cbd5e1', inGrp, 0.26, 0, 0);
    addBox(ductW * 0.96, 0.60, 0.06, 0, 0.94, -ductW * 0.5 - 0.46, lib.yellow, '#eab308', inGrp);
    addBox(ductW * 0.78, 0.44, 0.05, 0, 0.94, -ductW * 0.5 - 0.50, lib.aluSilver, '#e2e8f0', inGrp);
    addBox(0.22, 0.032, 0.045, 0, 1.06, -ductW * 0.5 - 0.55, lib.aluDark, '#334155', inGrp);
    g.add(inGrp);
  }

  return g;
}

// Local diagnostics only. Sample actual renders without starting an idle render loop.
function createPerfProbe() {
  if (typeof location === 'undefined' || !['localhost', '127.0.0.1'].includes(location.hostname) ||
      new URLSearchParams(location.search).get('perf') !== '1') return null;
  const label = document.createElement('output');
  label.style.cssText = 'position:fixed;bottom:5px;left:5px;pointer-events:none;z-index:99999;background:#101820ed;color:#dcfce7;padding:4px 8px;font:11px monospace';
  document.body.appendChild(label);
  const samples = new Float64Array(300);
  let last = 0, shown = 0, count = 0, trailing = 0, wasContinuous = false;
  const probe = {
    rebuilds: 0, buildMs: 0, simMs: 0, reused: 0, created: 0, previews: 0,
    frame(renderer, continuous = false) {
      const now = performance.now();
      // Demand rendering can sleep indefinitely. Never treat an idle gap as a slow frame.
      if (last && (now - last <= 250 || (continuous && wasContinuous))) {
        samples[count++ % samples.length] = now - last;
      } else {
        count = 0;
      }
      last = now;
      wasContinuous = continuous;
      if (!continuous) this.simMs = 0;
      if (now - shown >= 500) {
        this.publish(renderer);
      } else if (!trailing) {
        trailing = setTimeout(() => this.publish(renderer), 500 - (now - shown));
      }
    },
    publish(renderer) {
      clearTimeout(trailing);
      trailing = 0;
      shown = performance.now();
      const times = samples.slice(0, Math.min(count, samples.length)).sort();
      const pct = p => times[Math.ceil(times.length * p) - 1] || 0;
      const mean = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      const tail = times.slice(-Math.ceil(times.length / 100));
      const low = tail.length >= 1 && times.length >= 100 ? 1000 * tail.length / tail.reduce((a, b) => a + b, 0) : null;
      const { render, memory } = renderer.info;
      this.stats = {
        fps: mean ? Math.round(1000 / mean) : null, low1: low, p95: pct(.95), p99: pct(.99),
        calls: render.calls, triangles: render.triangles, geometries: memory.geometries,
        textures: memory.textures, heapMiB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null
      };
      label.textContent = `FPS ${this.stats.fps ?? '—'} · P95 ${pct(.95).toFixed(1)}ms · Draw ${render.calls} · Tex ${memory.textures} · Build ${this.rebuilds} / ${this.buildMs.toFixed(1)}ms · Sim ${this.simMs.toFixed(1)}ms`;
    },
    reset() {
      clearTimeout(trailing);
      trailing = 0;
      wasContinuous = false;
      last = shown = count = this.rebuilds = this.reused = this.created = this.previews = 0;
      this.simMs = this.buildMs = 0;
      this.stats = null;
    }
  };
  window.factoryPerf = probe;
  return probe;
}

export class FactoryScene3D {
  constructor(canvas, store, callbacks = {}) {
    this.canvas = canvas;
    this.store = store;
    this.cb = callbacks;
    this._perf = createPerfProbe();

    this.THREE = null;
    this.modelCache = new LibraryModelCache();
    this.mode = 'initializing'; // 'three' | 'fallback'
    this._dirty = true;
    this._rafId = null;
    this._tween = null;
    this._cameraChangeCb = null;
    this._flyAnimId = null;
    this._bottomViewActive = false;
    this._spotlightLineKey = null;
    this._spotlightSolo = false;
    this._dimmedOriginals = new WeakMap();
    this._dimmedClones = new Set();
    this._sharedRouteMats = new Map();
    this._postRenderHook = null;
    this._recordingSizeLock = null;
    this.projectionMode = 'persp';
    this.showFloatingLabels = true;

    // Camera chuẩn theo mm (dùng chung cho cả Three.js & Fallback Offline)
    this.camPosMm = { x: 51000, y: 84000, z: 54000 };
    this.camTargetMm = { x: 51000, y: 24000, z: 0 };

    this._init();
  }

  async _init() {
    this.initError = null;
    try {
      const [THREE, orbitMod] = await Promise.all([
        import('../lib/three.module.min.js'),
        import('../lib/OrbitControls.js')
      ]);
      this.THREE = THREE;
      this.OrbitControls = orbitMod.OrbitControls;
      try {
        const envMod = await import('../lib/RoomEnvironment.js');
        this.RoomEnvironment = envMod.RoomEnvironment;
      } catch (_) {
        this.RoomEnvironment = null;
      }
      this._setupThreeWebGL();
      this.mode = 'three';
    } catch (err) {
      this.initError = err?.message || String(err);
      console.error('[FactoryScene3D] WebGL init failed:', err);
      this._setupFallbackCanvas3D();
      this.mode = 'fallback';
    }
    this.cb.onEngineReady?.(this.mode === 'three' ? 'WebGL Three.js • i5 Eco' : '3D Offline Core • i5 Eco');

    this.store.subscribe((topic) => {
      if (topic === 'spatial') {
        this.onSpatialVisibilityChanged({ animate: true });
        return;
      }
      if (topic === 'visibility') {
        const nextVisSig = this._computeNonSpatialVisSig();
        if (
          this.mode === 'three' &&
          !this._rebuildScheduled &&
          this._lastVisBuildSig &&
          nextVisSig === this._lastVisBuildSig &&
          !this.store.isolateTarget
        ) {
          this.onSpatialVisibilityChanged({ animate: true });
          return;
        }
      }
      if (topic === 'change') {
        this._spatialLvState?.clear?.();
        this._spatialWsState?.clear?.();
        this._wasSpatialExploded = false;
      }
      if (topic === 'selection') {
        if (!this._deferRebuild && this._tryIncrementalPartSelectionUpdate()) {
          return;
        }
      }
      if (topic === 'geometry' || topic === 'visibility' || topic === 'selection' || topic === 'change' || topic === 'library') {
        if (this._deferRebuild && typeof requestAnimationFrame === 'function') {
          this._scheduleRebuild();
        } else {
          this.rebuildScene();
        }
      }
    });

    this.resize();
    this.rebuildScene();
  }

  setDeferRebuild(flag) {
    this._deferRebuild = Boolean(flag);
    if (!this._deferRebuild && this._rebuildScheduled) {
      this._rebuildScheduled = false;
      this.rebuildScene();
    }
  }

  // ========================================================================
  // PHẦN A: THREE.JS WEBGL ENGINE (TỐI ƯU CACHE GEOMETRY & MATERIAL CHO I5)
  // ========================================================================
  _setupThreeWebGL() {
    const THREE = this.THREE;

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      });
    } catch (_) {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'default'
      });
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    if ('outputColorSpace' in this.renderer && THREE.SRGBColorSpace) {
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    this.renderer.shadowMap.enabled = !this.store.ecoMode;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    // Tự động nhận diện GPU tích hợp trên máy Core i5 văn phòng (Intel UHD / Iris Xe / RAM chia sẻ) để tối ưu DPR & ShadowMap
    this._isIntegratedGpu = false;
    try {
      const gl = this.renderer.getContext?.();
      const dbg = gl?.getExtension?.('WEBGL_debug_renderer_info');
      const gpuStr = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl?.getParameter?.(gl.RENDERER) || '');
      const hasDiscrete = /rtx|gtx|radeon\s+rx|quadro|arc\s+a\d/i.test(gpuStr);
      const isIgpuName = /intel|uhd|iris|hd\s*graphics|mali|adreno|swiftshader|basic\s*render/i.test(gpuStr);
      const lowSysMem = typeof navigator !== 'undefined' && Number(navigator.deviceMemory || 16) <= 8;
      this._isIntegratedGpu = !hasDiscrete && (isIgpuName || lowSysMem);
    } catch (_) {
      this._isIntegratedGpu = false;
    }

    this.scene = new THREE.Scene();
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const studioEnv = this._buildFactorySoftboxEnv(THREE);
      // Độ khuếch tán 0.064 sắc nét hơn cho mép vát clearcoat & kính máy nhưng vẫn tuyệt đối không lóa vệt đèn trên sàn!
      this.scene.environment = pmrem.fromScene(studioEnv, 0.064).texture;
      if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.84;
      studioEnv.traverse(o => {
        if (o.geometry) o.geometry.dispose?.();
        if (o.material) o.material.dispose?.();
      });
      pmrem.dispose();
    } catch (e) {
      console.warn('[FactoryScene3D] Softbox PMREM skipped:', e);
    }

    this.floorSystem = new FloorMaterialSystem(THREE);
    this.perspCamera = new THREE.PerspectiveCamera(42, 1.5, 0.25, 1800);
    this.orthoHalfH = 14;
    this.orthoCamera = new THREE.OrthographicCamera(-21, 21, 14, -14, -800, 2200);
    this.projectionMode = this.projectionMode || 'persp';
    this.camera = this.perspCamera;
    this._applyPoseToThreeCamera();

    this.controls = new this.OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.16;
    this.controls.rotateSpeed = 0.90;
    this.controls.zoomSpeed = 1.08;
    this.controls.panSpeed = 0.92;
    if (this.THREE?.MOUSE) {
      this.controls.mouseButtons = {
        LEFT: this.THREE.MOUSE.PAN,
        MIDDLE: this.THREE.MOUSE.PAN,
        RIGHT: this.THREE.MOUSE.ROTATE
      };
    }
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = Math.PI * 0.492;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 520.0;
    this.controls.target.set(
      this.camTargetMm.x * MM_TO_M,
      this.camTargetMm.z * MM_TO_M,
      this.camTargetMm.y * MM_TO_M
    );
    this.controls.update();
    this._notifyCameraChange();

    this._dampingRafId = null;
    this._inDampStep = false;
    this._kickOrbitDampingSettle = () => {
      if (this._inDampStep || this._dampingRafId || this._flyAnimId || this._fpsWalkActive || typeof requestAnimationFrame !== 'function') return;
      let prevPx = this.camera.position.x, prevPy = this.camera.position.y, prevPz = this.camera.position.z;
      let prevTx = this.controls.target.x, prevTy = this.controls.target.y, prevTz = this.controls.target.z;
      let stillFrames = 0;
      const stepDamp = () => {
        this._dampingRafId = null;
        if (!this.controls || !this.controls.enabled || this._flyAnimId || this._fpsWalkActive) return;
        this._inDampStep = true;
        try {
          this.controls.update();
        } finally {
          this._inDampStep = false;
        }
        const moved =
          Math.abs(this.camera.position.x - prevPx) +
          Math.abs(this.camera.position.y - prevPy) +
          Math.abs(this.camera.position.z - prevPz) +
          Math.abs(this.controls.target.x - prevTx) +
          Math.abs(this.controls.target.y - prevTy) +
          Math.abs(this.controls.target.z - prevTz);
        prevPx = this.camera.position.x; prevPy = this.camera.position.y; prevPz = this.camera.position.z;
        prevTx = this.controls.target.x; prevTy = this.controls.target.y; prevTz = this.controls.target.z;
        if (moved > 1.5e-5) {
          stillFrames = 0;
          this._dampingRafId = requestAnimationFrame(stepDamp);
        } else if (stillFrames < 3) {
          stillFrames += 1;
          this._dampingRafId = requestAnimationFrame(stepDamp);
        }
      };
      this._dampingRafId = requestAnimationFrame(stepDamp);
    };

    this._orbitPointerActive = false;
    this.controls.addEventListener('start', () => {
      // Chỉ đánh dấu bắt đầu tương tác con trỏ — KHÔNG giảm DPR / resize WebGL ngay tại pointerdown
      // vì nhấp chuột phải/trái đứng yên mở-đóng popup không di chuyển camera nhưng setSize sẽ xóa đen backbuffer!
      this._orbitPointerActive = true;
    });
    this.controls.addEventListener('end', () => {
      this._orbitPointerActive = false;
      if (this._interactiveDprActive) {
        this._scheduleInteractiveDprRestore(130);
      }
    });
    this.canvas?.addEventListener?.('wheel', () => {
      this._setInteractiveCameraMotion(true);
      this._scheduleInteractiveDprRestore(150);
      this._kickOrbitDampingSettle();
    }, { passive: true });

    this.controls.addEventListener('change', () => {
      if (this._orbitPointerActive && !this._interactiveDprActive) {
        this._setInteractiveCameraMotion(true);
      }
      if (this._interactiveDprActive) {
        this._scheduleInteractiveDprRestore(140);
      }
      this._syncPoseFromThreeCamera();
      this._updateUndersideFloorVisibility();
      this._syncCleanroomCeilingVisibility();
      this._syncFloatingLabelsDistanceLod();
      this._updateDynamicShadowFocus(false);
      this._notifyCameraChange();
      this._onCameraMoveDimSync?.();
      this.requestRender();
      this._kickOrbitDampingSettle();
    });

    // Hệ thống ánh sáng Studio 3 điểm + Bóng đổ mềm PCFSoftShadowMap (Demand-driven siêu mượt trên i5!)
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x151e2e, 0.46);
    this.hemiLight.position.set(0, 50, 0);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff5e8, 1.42);
    this.keyLight.position.set(28, 42, 30);
    this.keyLight.castShadow = !this.store.ecoMode;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 160;
    this.keyLight.shadow.bias = -0.00035;
    this.keyLight.shadow.normalBias = 0.024;
    this.keyLight.shadow.radius = 2.6;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.48);
    this.rimLight.position.set(-28, 24, -26);
    this.scene.add(this.rimLight);

    this.fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.20);
    this.fillLight.position.set(0, 14, 34);
    this.scene.add(this.fillLight);

    this._simShadowFrame = 0;

    // Kho Geometry dùng chung toàn nhà máy (tiết kiệm 95% VRAM & RAM trên i5!)
    this.unitBox = new THREE.BoxGeometry(1, 1, 1);
    this.unitBox.userData._sharedCached = true;
    this.unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
    this.unitCyl.userData._sharedCached = true;
    this.unitPlane = new THREE.PlaneGeometry(1, 1);
    this.unitPlane.rotateX(-Math.PI / 2);
    this.unitPlane.userData._sharedCached = true;
    this._contactShadowMat = null;
    this.matCache = new Map();
    this.floorTexCache = new Map();
    this._opLabelCache = new Map();
    this._roofPlaqueCache = new Map();
    this._floorStencilCache = new Map();
    this._stackBadgeMeta = new Map();

    this.rootGroup = new THREE.Group();
    this.guideGroup = new THREE.Group();
    this.cadDimGroup = new THREE.Group();
    this.guideLinesGroup = new THREE.Group();
    this.guideLinesGroup.name = 'cad_guide_lines_group';
    this.guideDraftGroup = new THREE.Group();
    this.guideDraftGroup.name = 'cad_guide_draft_group';
    this.railHoverGroup = new THREE.Group();
    this._hoveredRailKey = null;
    this.clearanceGroup = new THREE.Group();
    this.routeGroup = new THREE.Group();
    this.routeDraftGroup = new THREE.Group();
    this.dynamicRouteGroup = new THREE.Group();
    this.simGroup = new THREE.Group();
    this.chuteSimGroup = new THREE.Group();
    this.chuteSimGroup.name = 'chute_trash_sim_group';
    this._chuteDropPool = [];
    this._activeChuteDropIds = new Set();
    this.showFloorGrid = false;
    this.ceilingGroup = new THREE.Group();
    this.ceilingGroup.visible = false;
    this.fpsWorkerGroup = new THREE.Group();
    this.fpsWorkerGroup.visible = false;
    this.fpsWorkerRig = null;
    this._fpsWalkActive = false;
    this.floorPickerGroup = new THREE.Group();
    this.floorPickerGroup.name = 'floor_stack_picker_3d';
    this.floorPickerPickables = [];
    this._floorPickerCache = null;
    this._floorPickerPickablesCached = [];
    this._floorPickerBuildSig = '';
    this._floorPickerWarmupId = null;
    this._floorPickerWarmupIsIdle = false;
    this._viewportW = 0;
    this._viewportH = 0;
    this.upperAnchorGroup = new THREE.Group();
    this.upperAnchorGroup.name = 'upper_floor_wall_anchors';
    this.snapAnchorRingGroup = new THREE.Group();
    this.snapAnchorRingGroup.name = 'active_snap_anchor_ring';
    this.levelLayerGroups = new Map();
    this._floorPickerHovered = null;
    this._floorPickerHoverKey = '';
    this._pickerHoverRaf = null;
    this._dimmedMatCache = new WeakMap();
    this._floorPickerMeta = new Map();
    this._explodeRafId = null;
    this.partGroups = new Map();
    this.pickables = [];
    this.slabPickables = [];
    this.markingPickables = [];
    this.aislePickables = [];
    this.wallPickables = [];
    this.structHandlePickables = [];
    this.railDevicePickables = [];
    this.convEndHandlePickables = [];
    this.chuteNodePickables = [];
    this.routePickables = [];
    this._hoveredRouteKey = null;
    this._stripeTexCache = new Map();
    this.scene.add(this.rootGroup);
    this.scene.add(this.floorPickerGroup);
    this.scene.add(this.upperAnchorGroup);
    this.scene.add(this.snapAnchorRingGroup);
    this.scene.add(this.guideGroup);
    this.scene.add(this.cadDimGroup);
    this.scene.add(this.guideLinesGroup);
    this.scene.add(this.guideDraftGroup);
    this.scene.add(this.railHoverGroup);
    this.scene.add(this.clearanceGroup);
    this.scene.add(this.routeGroup);
    this.scene.add(this.routeDraftGroup);
    this.scene.add(this.dynamicRouteGroup);
    this.scene.add(this.simGroup);
    this.scene.add(this.chuteSimGroup);
    this.scene.add(this.ceilingGroup);
    this.scene.add(this.fpsWorkerGroup);

    this._simCallback = null;
    this._simRaf = null;
    this._simLastTs = 0;

    // Click Raycast chọn thiết bị trực tiếp trong không gian 3D (chỉ gắn khi không dùng bộ chọn ngoài của game.js để tránh double-toggle Shift+Click!)
    this.raycaster = new THREE.Raycaster();
    if (!this.cb.externalPicking) this._bindThreePicking();
    this.applyVisualTheme();
  }

  _buildFactorySoftboxEnv(THREE) {
    // Vòm Studio phòng sạch công nghiệp chống lóa sàn: nhấn rõ cạnh vát sơn tĩnh điện clearcoat, kính máy & khung nhôm xước
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xc4d0de);

    const makePanel = (w, h, r, g, b, pos, rot) => {
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      mat.color.setRGB(r, g, b);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(pos[0], pos[1], pos[2]);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      envScene.add(m);
    };

    // Skylight trần khuếch tán mềm giữ sàn epoxy êm mắt, không tạo sọc lóa gương
    makePanel(48, 42, 1.16, 1.20, 1.26, [0, 15.0, 0], [Math.PI / 2, 0, 0]);
    // Softbox Key ấm (phải-trước) tách rõ khối sáng/tối trên thân máy và cạnh vát bevel
    makePanel(22, 10, 1.92, 1.84, 1.72, [18, 8.5, 14], [0.22, -Math.PI * 0.65, 0]);
    // Dải hắt cạnh góc nghiêng bên hông tạo vệt phản chiếu mảnh sang trọng trên kính buồng máy & ray inox (không chiếu thẳng xuống sàn)
    makePanel(18, 3.6, 2.18, 2.26, 2.38, [22, 11.2, -4], [0.28, -Math.PI * 0.5, 0]);
    // Softbox Rim mát sắc nét (trái-sau) tách đường biên khung nhôm & vỏ xám than
    makePanel(22, 9, 1.06, 1.28, 1.54, [-18, 7.5, -14], [0.18, Math.PI * 0.32, 0]);
    // Tấm Fill ngang tiết chế giữ chiều sâu Baked AO trong khe tủ và hốc feeder
    makePanel(24, 7, 0.76, 0.82, 0.90, [0, 5.5, 20], [0, Math.PI, 0]);
    // Nền hấp thụ ánh sáng gầm sâu giúp thiết bị có độ nặng và bám sàn chắc chắn
    makePanel(52, 52, 0.18, 0.22, 0.27, [0, -6, 0], [-Math.PI / 2, 0, 0]);

    return envScene;
  }

  _getContactShadowMat(THREE) {
    if (this._contactShadowMat) return this._contactShadowMat;
    if (typeof document === 'undefined') {
      this._contactShadowMat = new THREE.MeshBasicMaterial({
        color: 0x020617,
        transparent: true,
        opacity: 0.36,
        depthWrite: false
      });
      return this._contactShadowMat;
    }
    // Bóng tiếp xúc chân đế 2 tầng (256x256 bo chữ nhật mềm khớp hình học máy/kệ/bàn, tốn 0 ms GPU)
    const S = 256;
    const cvs = document.createElement('canvas');
    cvs.width = S;
    cvs.height = S;
    const ctx = cvs.getContext('2d');
    const drawRoundedRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };
    ctx.clearRect(0, 0, S, S);
    // Lớp 1: Vầng AO lan mềm quanh đế thiết bị
    const penumbraLayers = [
      { pad: 14, r: 44, alpha: 0.045 },
      { pad: 24, r: 38, alpha: 0.065 },
      { pad: 34, r: 32, alpha: 0.085 },
      { pad: 44, r: 26, alpha: 0.11 },
      { pad: 54, r: 22, alpha: 0.14 },
      { pad: 64, r: 18, alpha: 0.16 }
    ];
    for (const lyr of penumbraLayers) {
      drawRoundedRect(lyr.pad, lyr.pad, S - lyr.pad * 2, S - lyr.pad * 2, lyr.r);
      ctx.fillStyle = `rgba(3, 7, 18, ${lyr.alpha})`;
      ctx.fill();
    }
    // Lớp 2: Lõi tiếp xúc đậm sát gầm máy tăng cảm giác trọng lực bám sàn
    const coreGrad = ctx.createRadialGradient(S * 0.5, S * 0.5, 18, S * 0.5, S * 0.5, S * 0.36);
    coreGrad.addColorStop(0.0, 'rgba(2, 6, 16, 0.30)');
    coreGrad.addColorStop(0.7, 'rgba(2, 6, 16, 0.16)');
    coreGrad.addColorStop(1.0, 'rgba(2, 6, 16, 0.00)');
    ctx.fillStyle = coreGrad;
    ctx.fillRect(0, 0, S, S);

    const tex = new THREE.CanvasTexture(cvs);
    tex.userData = { _sharedCached: true };
    this._contactShadowMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    this._contactShadowMat.userData._sharedCached = true;
    return this._contactShadowMat;
  }

  _attachContactShadow(THREE, g, L, W, part) {
    if (!part || part.id === '__ghost__') return;
    if ((part.z || 0) > 40) return;
    if (part.assetId === 'CNV_JIG_RETURN_01' || part.shape === 'door' || part.shape === 'window' || part.shape === 'roller_door') return;
    if (!this.unitPlane) {
      this.unitPlane = new THREE.PlaneGeometry(1, 1);
      this.unitPlane.rotateX(-Math.PI / 2);
      this.unitPlane.userData._sharedCached = true;
    }
    const sh = new THREE.Mesh(this.unitPlane, this._getContactShadowMat(THREE));
    const pad = (part.shape === 'operator' || String(part.assetId || '').startsWith('OPR_')) ? 1.38 : 1.24;
    sh.scale.set(Math.max(0.32, L * pad), 1, Math.max(0.32, W * pad));
    sh.position.set(0, 0.005, 0);
    sh.renderOrder = 1;
    sh.userData.isContactShadow = true;
    g.add(sh);
  }

  _resolveBodyStyleGlb(part) {
    const style = String(part?.bodyStyle || '').trim();
    if (!style || style === 'default') return null;
    if (style === 'enclosure_closed') {
      return { key: 'OPT_JIG_XFER_CLOSED_01', url: './assets/glb/variants/OPT_JIG_XFER_CLOSED_01.glb', mode: 'fill', heightMult: 1.184 / 0.8 };
    }
    if (style === 'enclosure_open_hmi') {
      return { key: 'OPT_JIG_XFER_OPEN_HMI_01', url: './assets/glb/variants/OPT_JIG_XFER_OPEN_HMI_01.glb', mode: 'fill', heightMult: 1.382 / 0.8 };
    }
    if (style === 'chain_track') {
      return { key: 'CNV_CHAIN_TRACK_01', url: './assets/glb/CNV_CHAIN_TRACK_01.glb', mode: 'top_track', heightMult: 1.0 };
    }
    if (style === 'test_bench_light') {
      return { key: 'OPT_TEST_BENCH_LIGHT_01', url: './assets/glb/variants/OPT_TEST_BENCH_LIGHT_01.glb', mode: 'fill', heightMult: 1.0, fixedHeightM: 0.80 };
    }
    if (style === 'test_bench_dark') {
      return { key: 'OPT_TEST_BENCH_DARK_01', url: './assets/glb/variants/OPT_TEST_BENCH_DARK_01.glb', mode: 'fill', heightMult: 1.0, fixedHeightM: 0.80 };
    }
    return null;
  }

  _attachAutoRiserPillars(THREE, g, L, W, part, state) {
    if (!part || part.id === '__ghost__' || state === 'ghost') return;
    const zMm = Number(part.z) || 0;
    if (zMm < 20 || part.autoRiserPillars === false || !supportsAutoRiserPillars(part)) return;
    const zM = zMm * MM_TO_M;
    const insetX = Math.min(L * 0.22, Math.max(0.11, L * 0.10));
    const insetZ = Math.min(W * 0.22, Math.max(0.11, W * 0.10));
    const px = Math.max(0.08, L * 0.5 - insetX);
    const pz = Math.max(0.08, W * 0.5 - insetZ);
    const footSpan = Math.max(0.14, Math.min(0.28, Math.min(L, W) * 0.22));
    const coords = [
      [-px, -pz],
      [px, -pz],
      [-px, pz],
      [px, pz]
    ];
    if (L >= 2.2) {
      coords.push([0, -pz], [0, pz]);
    }
    for (let i = 0; i < coords.length; i++) {
      const [cx, cz] = coords[i];
      const pRes = this.modelCache.instantiateFromUrl(
        THREE,
        'OPT_MACHINE_RISER_PILLAR_01',
        './assets/glb/variants/OPT_MACHINE_RISER_PILLAR_01.glb',
        { x: footSpan, y: zM, z: footSpan },
        part.id,
        false,
        null,
        () => this._scheduleGlbReadyRebuild(),
        []
      );
      if (pRes && pRes.object) {
        pRes.object.position.set(cx, -zM, cz);
        pRes.object.userData.isAutoRiserPillar = true;
        pRes.object.traverse(o => {
          if (o.isMesh) {
            o.userData.partId = part.id;
            o.userData.isAutoRiserPillar = true;
          }
        });
        g.add(pRes.object);
      }
    }
  }

  _getPickProxyMat(THREE) {
    if (this._pickProxyMat) return this._pickProxyMat;
    const mat = new THREE.MeshBasicMaterial({ visible: false });
    mat.userData = { _sharedCached: true };
    this._pickProxyMat = mat;
    return mat;
  }

  _attachPartPickProxy(THREE, g, L, H, W, part) {
    if (!part || part.id === '__ghost__') return null;
    const proxy = new THREE.Mesh(this.unitBox, this._getPickProxyMat(THREE));
    const aid = String(part.assetId || '');
    const sx = Math.max(0.24, L);
    const sz = Math.max(0.24, W);
    let sy = Math.max(0.18, H);
    let py = sy * 0.5;
    const isBench = aid.startsWith('STN_') || part.shape === 'workstation';
    const isOfficeDesk = aid.startsWith('FAC_OFFICE_') && Boolean(part.traits?.workbench || part.canSupportTop);
    const isEnclosedConv = part.bodyStyle === 'enclosure_closed' || part.bodyStyle === 'enclosure_open_hmi';
    const isElevatedMainConv = (aid.startsWith('CNV_') || part.shape === 'conveyor' || part.moduleId === 'belt_conveyor_1m')
      && H >= 0.55
      && !isEnclosedConv
      && aid !== 'CNV_JIG_RETURN_01'
      && !part.traits?.is_return_conveyor;
    if (isOfficeDesk && H > 0.80) {
      // Giới hạn hộp chạm bàn văn phòng ở cao độ mặt bàn (<= 0.76m) để màn hình/PC đặt trên mặt 0.75m luôn click chọn trực tiếp được
      sy = 0.76;
      py = sy * 0.5;
    } else if (isBench && H > 0.90) {
      // Giới hạn hộp chạm bàn thao tác ở mặt bàn (<= 0.82m) để các thùng/khay/vật tư đặt trên bàn luôn click chọn trực tiếp được
      sy = 0.82;
      py = sy * 0.5;
    } else if (isElevatedMainConv) {
      // Bo gọn hộp chạm băng tải ở dải mặt băng trên cùng để băng tải hồi Jig đặt dưới gầm (0..0.25m) luôn click chọn trực tiếp được
      sy = 0.24;
      py = H - sy * 0.5;
    }
    proxy.scale.set(sx, sy, sz);
    proxy.position.set(0, py, 0);
    proxy.castShadow = false;
    proxy.receiveShadow = false;
    proxy.userData.partId = part.id;
    proxy.userData.isPickProxy = true;
    proxy.updateMatrix();
    proxy.matrixAutoUpdate = false;
    g.add(proxy);
    this.pickables.push(proxy);
    return proxy;
  }

  _syncMultiFloorShadowCasters() {
    if (this.mode !== 'three' || !this.partGroups?.size || !this.store) return;
    // Đóng băng cấu hình đổ bóng trong lúc đang mở bộ chọn tầng 3D: tránh bật castShadow đồng loạt
    // cho toàn bộ tầng dưới và ép GPU tích hợp biên dịch Shadow Shader ngay khung hình bấm đầu tiên!
    if (this.store.floorPickerOpen) return;
    const levels = this.store.factory?.levels || [];
    const isExploded = Boolean((this.store.explodeProgress || 0) > 0.05 || this.store._explodedLevels);
    let topVisibleElevMm = -Infinity;
    let visibleCount = 0;
    if (levels.length > 1 && !isExploded) {
      for (const lv of levels) {
        const disp = this.store.getUnexplodedLevelDisplayMode
          ? this.store.getUnexplodedLevelDisplayMode(lv.id)
          : 'full';
        if (disp === 'hidden') continue;
        visibleCount++;
        const elev = this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(lv.id) : Number(lv.elevation || 0);
        if (elev > topVisibleElevMm) topVisibleElevMm = elev;
      }
    }
    const cullCoveredFloors = levels.length > 1 && visibleCount > 1 && !isExploded && Number.isFinite(topVisibleElevMm);
    const sig = `${cullCoveredFloors ? topVisibleElevMm : 'ALL'}|${this._getGraphicsTier()}`;
    if (this._lastShadowCullSig === sig) return;
    this._lastShadowCullSig = sig;

    for (const entry of this.partGroups.values()) {
      if (!entry?.group || !entry?.part) continue;
      const pLvId = entry.part.levelId || 'lv-1';
      const pElev = this.store.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(pLvId)
        : Number(levels.find(l => l.id === pLvId)?.elevation || 0);
      const allowDirShadow = !cullCoveredFloors || (pElev >= topVisibleElevMm - 200) || isElevatorPart(entry.part) || isTrashChutePart(entry.part);
      entry.group.traverse((obj) => {
        if (!obj.isMesh || obj.userData?.isPickProxy || obj.userData?.isContactShadow) return;
        if (obj.userData._canCastShadow === undefined) {
          obj.userData._canCastShadow = Boolean(obj.castShadow);
        }
        obj.castShadow = allowDirShadow ? Boolean(obj.userData._canCastShadow) : false;
      });
    }
    if (this.levelLayerGroups?.size) {
      for (const [lvId, lvGrp] of this.levelLayerGroups.entries()) {
        if (!lvGrp) continue;
        const lvElev = this.store.getLevelRealElevationMm
          ? this.store.getLevelRealElevationMm(lvId)
          : Number(levels.find(l => l.id === lvId)?.elevation || 0);
        const allowLvShadow = !cullCoveredFloors || (lvElev >= topVisibleElevMm - 200);
        lvGrp.traverse((obj) => {
          if (!obj.userData?._isWorkshopStaticBatch) return;
          if (obj.userData._canCastShadow === undefined) {
            obj.userData._canCastShadow = Boolean(obj.castShadow);
          }
          obj.castShadow = allowLvShadow ? Boolean(obj.userData._canCastShadow) : false;
        });
      }
    }
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  _getGraphicsTier() {
    const q = String(this.store.graphicsQuality || (this.store.ecoMode ? 'eco' : 'studio')).toLowerCase();
    if (q === 'eco' || this.store.ecoMode) return 'eco';
    if (q === 'ultra') return 'ultra';
    return 'studio';
  }

  _updateDynamicShadowFocus(force = false) {
    if (!this.keyLight || !this.renderer || !this.camera || !this.controls) return;
    const tier = this._getGraphicsTier();
    if (tier === 'eco') return;

    // Khi đang Trình chiếu, Camera đang bay mượt hoặc đang mở bộ chọn tầng 3D: KHÓA vùng bóng ổn định
    if (!force && (this._presentationActive || this._flyAnimId || this.store?.floorPickerOpen)) {
      return;
    }

    const tgt = this.controls.target;
    const dist = this.camera.position.distanceTo(tgt);
    const halfSpan = Math.max(14.0, Math.min(48, dist * 0.82));
    // Khóa tâm bóng theo bước texel (texel-snapping) để chống rung/lượn viền bóng hoàn toàn
    const mapSz = this.keyLight.shadow.mapSize?.width || 2048;
    const texel = (halfSpan * 2) / Math.max(512, mapSz);
    const cx = Math.round(tgt.x / texel) * texel;
    const cz = Math.round(tgt.z / texel) * texel;

    const last = this._lastShadowFocus;
    if (
      !force && last &&
      Math.hypot(cx - last.cx, cz - last.cz) < Math.max(3.6, halfSpan * 0.28) &&
      Math.abs(halfSpan - last.halfSpan) < Math.max(3.2, halfSpan * 0.28)
    ) {
      return;
    }
    this._lastShadowFocus = { cx, cz, halfSpan };

    this.keyLight.target.position.set(cx, 0, cz);
    this.keyLight.target.updateMatrixWorld();
    this.keyLight.position.set(cx + halfSpan * 0.72, Math.max(18, halfSpan * 1.18), cz + halfSpan * 0.66);
    const cam = this.keyLight.shadow.camera;
    cam.left = -halfSpan;
    cam.right = halfSpan;
    cam.top = halfSpan;
    cam.bottom = -halfSpan;
    cam.near = 2;
    cam.far = Math.max(110, halfSpan * 4.5);
    cam.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  _fitShadowCameraToFactory(highResExport = false) {
    if (!this.keyLight || !this.renderer) return;
    const tier = this._getGraphicsTier();
    const shadowsOn = tier !== 'eco';
    this.renderer.shadowMap.enabled = shadowsOn;
    this.keyLight.castShadow = shadowsOn;
    if (!shadowsOn) return;

    // Tự động hạ ShadowMap xuống 1024px trên GPU tích hợp i5 hoặc nhà máy quy mô lớn (>= 220 thiết bị) ở chế độ Studio để tiết kiệm băng thông GPU
    const maxTex = this.renderer.capabilities?.maxTextureSize || 2048;
    const isHeavyMultiFloor = (this.store?.factory?.parts?.length || 0) >= 220;
    const useCompactShadow = !highResExport && tier === 'studio' && (this._isIntegratedGpu || isHeavyMultiFloor);
    const wantSize = (highResExport && maxTex >= 4096) ? 4096 : (useCompactShadow ? 1024 : 2048);
    if (this.keyLight.shadow.mapSize.width !== wantSize) {
      this.keyLight.shadow.mapSize.set(wantSize, wantSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    this.keyLight.shadow.radius = tier === 'ultra' ? 2.2 : 2.5;
    if (this._presentationActive && !highResExport) {
      // Bao trọn toàn bộ khu vực chuyền hiện tại 1 lần duy nhất -> trình chiếu lướt 60fps tuyệt đối không khựng!
      const b = computeVisibleBounds(this.store, false);
      const cx = (b.cx || 0) * MM_TO_M;
      const cz = (b.cy || 0) * MM_TO_M;
      const halfSpan = Math.max(16, Math.min(44, (b.span || 26000) * MM_TO_M * 0.56));
      this._lastShadowFocus = { cx, cz, halfSpan };
      this.keyLight.target.position.set(cx, 0, cz);
      this.keyLight.target.updateMatrixWorld();
      this.keyLight.position.set(cx + halfSpan * 0.72, Math.max(20, halfSpan * 1.18), cz + halfSpan * 0.66);
      const cam = this.keyLight.shadow.camera;
      cam.left = -halfSpan;
      cam.right = halfSpan;
      cam.top = halfSpan;
      cam.bottom = -halfSpan;
      cam.near = 2;
      cam.far = Math.max(120, halfSpan * 4.5);
      cam.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
      return;
    }
    this._updateDynamicShadowFocus(true);
  }

  _rebuildCleanroomCeiling() {
    if (!this.ceilingGroup || !this.THREE) return;
    const THREE = this.THREE;
    this._disposeOverlayGroup(this.ceilingGroup);

    const fac = this.store.factory;
    const lv = this.store.getActiveLevel?.() || fac.levels?.[0];
    const lvId = lv?.id || 'lv-1';
    const baseY = this.store.getLevelElevationMm(lvId) * MM_TO_M;
    const defaultCeilH = Math.max(2.4, ((lv?.height || 3800) * MM_TO_M));

    // Dựng trần phòng sạch theo đúng chiều cao đỉnh tường của từng xưởng đang hiện trên tầng hiện hành
    const regions = [];
    const wsOnLv = this.store.getWorkshops ? this.store.getWorkshops(lvId) : [];
    const actWsId = this.store.spatialScopeMode === 'workshop' ? this.store.activeWorkshopId : null;
    let activeWsCeilY = null;
    if (wsOnLv.length > 0) {
      for (const ws of wsOnLv) {
        if (!ws) continue;
        const wsMode = (this.store.spatialScopeMode === 'workshop' && this.store.getWorkshopDisplayMode)
          ? this.store.getWorkshopDisplayMode(ws.id)
          : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
        if (wsMode === 'hidden' || wsMode === 'ghost') continue;
        const wsWallMm = this.store.computeWorkshopWallTopStepMm
          ? this.store.computeWorkshopWallTopStepMm(ws.id, lvId)
          : (lv?.height || 3800);
        const hasCapAbove = Boolean(ws.roofEnabled) || Boolean(this.store.hasWorkshopUpperCoverage?.(ws.id));
        const wsH = Math.max(2.4, wsWallMm * MM_TO_M) - (hasCapAbove ? 0.03 : 0);
        const wsCeilY = baseY + wsH;
        if (actWsId && ws.id === actWsId) activeWsCeilY = wsCeilY;
        regions.push({
          minX: ws.minX * MM_TO_M,
          maxX: ws.maxX * MM_TO_M,
          minZ: ws.minY * MM_TO_M,
          maxZ: ws.maxY * MM_TO_M,
          ceilY: wsCeilY
        });
      }
    } else {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const sl of fac.slabs || []) {
        if ((sl.levelId || 'lv-1') !== lvId) continue;
        minX = Math.min(minX, sl.x * MM_TO_M);
        maxX = Math.max(maxX, (sl.x + sl.w) * MM_TO_M);
        minZ = Math.min(minZ, sl.y * MM_TO_M);
        maxZ = Math.max(maxZ, (sl.y + sl.d) * MM_TO_M);
      }
      if (Number.isFinite(minX)) {
        regions.push({ minX, maxX, minZ, maxZ, ceilY: baseY + defaultCeilH });
      }
    }
    if (!regions.length) return;

    let maxCeilY = -Infinity;
    const ceilMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.72,
      metalness: 0.06,
      side: THREE.FrontSide
    });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xf8fcff });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.65 });

    for (const reg of regions) {
      const spanX = Math.min(84, Math.max(3, reg.maxX - reg.minX));
      const spanZ = Math.min(64, Math.max(3, reg.maxZ - reg.minZ));
      const cx = (reg.minX + reg.maxX) * 0.5;
      const cz = (reg.minZ + reg.maxZ) * 0.5;
      const ceilY = reg.ceilY;
      if (ceilY > maxCeilY) maxCeilY = ceilY;

      // Mặt trần tấm thạch cao/nhôm phòng sạch (chỉ hiện khi nhìn từ dưới lên: FrontSide hướng -Y!)
      const ceilGeo = new THREE.PlaneGeometry(spanX, spanZ);
      ceilGeo.rotateX(Math.PI / 2);
      const ceilMesh = new THREE.Mesh(ceilGeo, ceilMat);
      ceilMesh.position.set(cx, ceilY, cz);
      this.ceilingGroup.add(ceilMesh);

      const rowStep = Math.max(3.6, spanZ / Math.min(8, Math.max(2, Math.round(spanZ / 4.2))));
      const nRows = Math.min(9, Math.max(1, Math.floor(spanZ / rowStep)));
      for (let r = 0; r < nRows; r++) {
        const rz = reg.minZ + ((r + 0.5) / nRows) * spanZ;
        const barLen = Math.max(1.6, spanX - 1.4);
        const housing = new THREE.Mesh(this.unitBox, housingMat);
        housing.scale.set(barLen, 0.045, 0.16);
        housing.position.set(cx, ceilY - 0.025, rz);
        this.ceilingGroup.add(housing);

        const strip = new THREE.Mesh(this.unitBox, ledMat);
        strip.scale.set(Math.max(1.2, barLen - 0.08), 0.014, 0.11);
        strip.position.set(cx, ceilY - 0.052, rz);
        this.ceilingGroup.add(strip);
      }

      const nCross = Math.min(12, Math.max(2, Math.floor(spanX / 5.5)));
      for (let k = 1; k < nCross; k++) {
        const rx = reg.minX + (k / nCross) * spanX;
        const beam = new THREE.Mesh(this.unitBox, housingMat);
        beam.scale.set(0.08, 0.06, spanZ);
        beam.position.set(rx, ceilY - 0.03, cz);
        this.ceilingGroup.add(beam);
      }
    }

    this._cleanroomCeilingY = activeWsCeilY !== null
      ? activeWsCeilY
      : (Number.isFinite(maxCeilY) ? maxCeilY : (baseY + defaultCeilH));
    mergeConveyorStaticMeshes(THREE, this.ceilingGroup);
    this._syncCleanroomCeilingVisibility();
  }

  /**
   * Tìm tầng phía trên gần nhất thực sự có mặt sàn phủ đè lên đoạn tường này (tránh cắt tường xưởng cao 9m
   * theo tầng lệch cốt 3.5m của xưởng thấp kề bên hoặc cắt tường chung 9m đi xuyên qua cao độ tầng phụ 3.5m).
   */
  _findCoveringUpperLevelForWall(fac, wallPath, curLvObj, levelsSorted) {
    if (!fac || !wallPath || !curLvObj || !Array.isArray(levelsSorted) || levelsSorted.length < 2) return null;
    const curElevMm = Number(curLvObj.elevation || 0);
    const rawWallHMm = Number(wallPath.height || 3600);
    const pts = wallPath.points || [];
    if (!pts.length) return null;

    // Xây danh sách điểm mẫu đại diện cho đường tường (các đỉnh & trung điểm từng đoạn)
    const probes = [];
    for (let i = 0; i < pts.length; i++) {
      probes.push({ x: pts[i].x, y: pts[i].y });
      if (i < pts.length - 1) {
        probes.push({ x: (pts[i].x + pts[i + 1].x) * 0.5, y: (pts[i].y + pts[i + 1].y) * 0.5 });
      }
    }

    const wsOnCur = this.store?.getWorkshops ? this.store.getWorkshops(curLvObj.id) : [];
    const allSlabs = fac.slabs || [];
    const marginMm = 260;

    for (const candLv of levelsSorted) {
      if (!candLv || candLv.id === curLvObj.id) continue;
      const candElevMm = Number(candLv.elevation || 0);
      if (candElevMm <= curElevMm + 300) continue;
      const storySpanMm = Math.max(1200, candElevMm - curElevMm);
      // Nếu tường được vẽ cao hơn hẳn cao độ tầng phụ này (VD: tường chung 9m đứng cạnh tầng phụ 3.5m) -> không cắt theo tầng phụ!
      if (rawWallHMm > storySpanMm + 450) continue;

      const candSlabs = allSlabs.filter(s => s && (s.levelId || 'lv-1') === candLv.id && (Number(s.z) || 0) <= 350);
      if (!candSlabs.length) {
        if (wsOnCur.length <= 1) return candLv;
        continue;
      }
      const covered = probes.some(pr => candSlabs.some(s =>
        pointInSlab2D(pr.x, pr.y, s) ||
        (pr.x >= s.x - marginMm && pr.x <= s.x + s.w + marginMm && pr.y >= s.y - marginMm && pr.y <= s.y + s.d + marginMm)
      ));
      if (covered) return candLv;
    }
    return null;
  }

  _getMetalRoofTexture(THREE, worldUvScale = false) {
    const cacheField = worldUvScale ? '_metalRoofPolyTex' : '_metalRoofTex';
    if (this[cacheField]) return this[cacheField];
    if (typeof document === 'undefined') return null;
    const cvs = document.createElement('canvas');
    cvs.width = 256;
    cvs.height = 256;
    const ctx = cvs.getContext('2d');
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, 0, 256, 256);
    const ribStep = 16;
    for (let x = 0; x < 256; x += ribStep) {
      const grad = ctx.createLinearGradient(x, 0, x + ribStep, 0);
      grad.addColorStop(0.0, '#475569');
      grad.addColorStop(0.18, '#94a3b8');
      grad.addColorStop(0.45, '#64748b');
      grad.addColorStop(0.82, '#526377');
      grad.addColorStop(1.0, '#334155');
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, ribStep, 256);
    }
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.lineWidth = 2;
    for (let y = 64; y < 256; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cvs);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.repeat.set(worldUvScale ? 0.28 : 3, worldUvScale ? 0.28 : 3);
    tex.userData = { ...(tex.userData || {}), _sharedCached: true };
    this[cacheField] = tex;
    return tex;
  }

  /**
   * Dựng nắp mái nhanh cho 1 xưởng ở đúng cao độ đỉnh tường của riêng xưởng đó (hỗ trợ cả sàn chữ nhật lẫn đa giác chữ L/T/khoét lỗ).
   */
  _buildWorkshopRoofCap3D(THREE, ws, roofTopMm) {
    if (!THREE || !ws || !ws.slabs?.length) return null;
    const pool = _getArchPool(THREE);
    const style = ws.roofStyle === 'metal' ? 'metal' : 'flat';
    const customHex = ws.roofColor && /^#[0-9a-f]{3,8}$/i.test(ws.roofColor) ? ws.roofColor : '';

    const flatTopMat = _getArchMat(THREE, pool, `ws_roof_flat_top_${customHex || 'def'}`, {
      color: customHex || 0xd6dde6,
      roughness: 0.84,
      metalness: 0.05
    });
    const parapetMat = _getArchMat(THREE, pool, 'ws_roof_parapet_trim', {
      color: 0x94a3b8,
      roughness: 0.62,
      metalness: 0.16
    });
    const fasciaMat = _getArchMat(THREE, pool, 'ws_roof_metal_fascia', {
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.58
    });
    let metalTopMat = null;
    let metalPolyMat = null;
    if (style === 'metal') {
      const mKey = `ws_roof_metal_top_${customHex || 'def'}`;
      if (!pool.mats.has(mKey)) {
        const tex = this._getMetalRoofTexture(THREE, false);
        const m = new THREE.MeshStandardMaterial({
          color: customHex || 0xcbd5e1,
          map: tex || null,
          roughness: 0.42,
          metalness: 0.52
        });
        m.userData = { _sharedCached: true };
        pool.mats.set(mKey, m);
      }
      metalTopMat = pool.mats.get(mKey);

      const mpKey = `ws_roof_metal_poly_${customHex || 'def'}`;
      if (!pool.mats.has(mpKey)) {
        const texP = this._getMetalRoofTexture(THREE, true);
        const mp = new THREE.MeshStandardMaterial({
          color: customHex || 0xcbd5e1,
          map: texP || null,
          roughness: 0.42,
          metalness: 0.52
        });
        mp.userData = { _sharedCached: true };
        pool.mats.set(mpKey, mp);
      }
      metalPolyMat = pool.mats.get(mpKey);
    }

    const deckMat = style === 'metal' ? metalTopMat : flatTopMat;
    const polyDeckMat = style === 'metal' ? (metalPolyMat || metalTopMat) : flatTopMat;
    const trimMat = style === 'metal' ? fasciaMat : parapetMat;
    const yBaseM = roofTopMm * MM_TO_M;
    const deckThickM = style === 'metal' ? 0.10 : 0.16;
    const primarySlabId = ws.primarySlabId || ws.slabs[0]?.id || null;
    const grp = new THREE.Group();
    grp.name = `ws_roof_${ws.id}`;
    grp.userData = { isWorkshopRoofCap: true, workshopId: ws.id, levelId: ws.levelId, slabId: primarySlabId };

    const tagRoofMesh = (mesh, slabId) => {
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData = {
        ...(mesh.userData || {}),
        isWorkshopRoofCap: true,
        workshopId: ws.id,
        levelId: ws.levelId,
        slabId
      };
      this.slabPickables.push(mesh);
      return mesh;
    };

    const addPerimeterTrimRing = (ringMm, slabId) => {
      if (!Array.isArray(ringMm) || ringMm.length < 3) return;
      const trimH = style === 'metal' ? 0.16 : 0.22;
      const trimW = style === 'metal' ? 0.08 : 0.14;
      const trimY = style === 'metal' ? (yBaseM + deckThickM * 0.5) : (yBaseM + deckThickM + trimH * 0.5 - 0.02);
      for (let i = 0; i < ringMm.length; i++) {
        const a = ringMm[i];
        const b = ringMm[(i + 1) % ringMm.length];
        const ax = a[0] * MM_TO_M, az = a[1] * MM_TO_M;
        const bx = b[0] * MM_TO_M, bz = b[1] * MM_TO_M;
        const dx = bx - ax, dz = bz - az;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.05) continue;
        const bar = new THREE.Mesh(pool.unitBox, trimMat);
        bar.scale.set(segLen + trimW, trimH, trimW);
        bar.position.set((ax + bx) * 0.5, trimY, (az + bz) * 0.5);
        bar.rotation.y = -Math.atan2(dz, dx);
        tagRoofMesh(bar, slabId);
        grp.add(bar);
      }
    };

    for (const s of ws.slabs) {
      if (!s || (Number(s.z) || 0) > 350) continue;
      const hasCustomPolys = Array.isArray(s.polys) && s.polys.length > 0;
      if (hasCustomPolys) {
        const polys = getSlabPolys(s);
        for (const poly of polys) {
          if (!Array.isArray(poly?.outer) || poly.outer.length < 3) continue;
          const outerVecs = poly.outer.map(pt => new THREE.Vector2((pt[0] - s.x) * MM_TO_M, -(pt[1] - s.y) * MM_TO_M));
          const shape = new THREE.Shape(outerVecs);
          for (const hRing of poly.holes || []) {
            if (!Array.isArray(hRing) || hRing.length < 3) continue;
            shape.holes.push(new THREE.Path(hRing.map(pt => new THREE.Vector2((pt[0] - s.x) * MM_TO_M, -(pt[1] - s.y) * MM_TO_M))));
          }
          const geo = new THREE.ExtrudeGeometry(shape, { depth: deckThickM, bevelEnabled: false });
          geo.rotateX(-Math.PI / 2);
          const mesh = new THREE.Mesh(geo, polyDeckMat);
          mesh.position.set(s.x * MM_TO_M, yBaseM, s.y * MM_TO_M);
          tagRoofMesh(mesh, s.id);
          grp.add(mesh);
          addPerimeterTrimRing(poly.outer, s.id);
          for (const hRing of poly.holes || []) {
            addPerimeterTrimRing(hRing, s.id);
          }
        }
      } else {
        const overhangM = style === 'metal' ? 0.18 : 0.08;
        const wM = Math.max(0.5, (s.w || 4000) * MM_TO_M) + overhangM * 2;
        const dM = Math.max(0.5, (s.d || 4000) * MM_TO_M) + overhangM * 2;
        const cxM = (s.x + (s.w || 4000) * 0.5) * MM_TO_M;
        const czM = (s.y + (s.d || 4000) * 0.5) * MM_TO_M;
        const deck = new THREE.Mesh(pool.unitBox, deckMat);
        deck.scale.set(wM, deckThickM, dM);
        deck.position.set(cxM, yBaseM + deckThickM * 0.5, czM);
        tagRoofMesh(deck, s.id);
        grp.add(deck);

        // Đường sống tôn / xà gồ nổi tinh tế cho kiểu Mái tôn
        if (style === 'metal') {
          const ribAlongX = wM >= dM;
          const spanAcross = ribAlongX ? dM : wM;
          const spanAlong = ribAlongX ? wM : dM;
          const ribCount = Math.max(3, Math.min(28, Math.round(spanAcross / 1.15)));
          for (let ri = 0; ri < ribCount; ri++) {
            const frac = (ri + 0.5) / ribCount - 0.5;
            const rib = new THREE.Mesh(pool.unitBox, trimMat);
            if (ribAlongX) {
              rib.scale.set(spanAlong - 0.04, 0.036, 0.045);
              rib.position.set(cxM, yBaseM + deckThickM + 0.018, czM + frac * (dM - 0.2));
            } else {
              rib.scale.set(0.045, 0.036, spanAlong - 0.04);
              rib.position.set(cxM + frac * (wM - 0.2), yBaseM + deckThickM + 0.018, czM);
            }
            rib.castShadow = false;
            rib.receiveShadow = false;
            rib.raycast = () => {};
            rib.userData = { isWorkshopRoofCap: true, workshopId: ws.id, levelId: ws.levelId };
            grp.add(rib);
          }
        }

        const x0 = s.x - overhangM * 1000;
        const y0 = s.y - overhangM * 1000;
        const x1 = s.x + (s.w || 4000) + overhangM * 1000;
        const y1 = s.y + (s.d || 4000) + overhangM * 1000;
        addPerimeterTrimRing([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], s.id);
      }
    }
    return grp;
  }

  _syncCleanroomCeilingVisibility() {
    if (!this.ceilingGroup || !this.camera || !this.controls) return;
    const tier = this._getGraphicsTier();
    if (tier === 'eco' || this.projectionMode === 'ortho' || this._bottomViewActive) {
      this.ceilingGroup.visible = false;
      return;
    }
    // Chế độ Đi bộ góc nhìn thứ nhất (cao độ mắt ~1.62m, cách trần >2.1m): luôn hiển thị hệ trần phòng sạch chân thực
    if (Boolean(this._fpsWalkActive) && !this.store?.floorPickerOpen) {
      this.ceilingGroup.visible = true;
      return;
    }
    // Trong chế độ Tách lớp chọn tầng 3D hoặc các góc lia bay trên cao của Trình chiếu, khóa tắt hệ xà gồ & máng đèn trần
    // để thanh xà ngang KHÔNG BAO GIỜ cắt qua mặt cắt gần (camera.near) gây vệt nháy ngang ~1 giây khi chuyển cảnh!
    if (Boolean(this.store?.floorPickerOpen) || Boolean(this._presentationActive) || tier !== 'ultra') {
      this.ceilingGroup.visible = false;
      return;
    }
    const ceilY = Number(this._cleanroomCeilingY || 3.8);
    const camY = this.camera.position.y;
    const lookingLevelOrUp = this.controls.target.y >= (camY - 0.28);
    const threshY = this.ceilingGroup.visible ? (ceilY - 1.45) : (ceilY - 1.75);
    this.ceilingGroup.visible = lookingLevelOrUp && camY < threshY;
  }

  setPresentationVisualActive(active) {
    const next = Boolean(active);
    const changed = Boolean(this._presentationActive) !== next;
    this._presentationActive = next;
    if (this.guideLinesGroup) this.guideLinesGroup.visible = !next;
    if (this.guideDraftGroup) this.guideDraftGroup.visible = !next;
    if (!this._presentationActive) {
      this._applyFloatingLabelsVisibility();
    }
    this._syncCleanroomCeilingVisibility();
    this._fitShadowCameraToFactory(false);
    // Wave 45D (B2): khi vào/thoát Trình chiếu, đồng bộ batch 1 lần duy nhất để chuyển chuyền spotlight tức thì không rebuildScene()
    if (changed && this.mode === 'three' && this.rootGroup) {
      let hasStaticBatches = false;
      this.rootGroup.traverse((o) => {
        if (o.userData?._isWorkshopStaticBatch) hasStaticBatches = true;
      });
      if ((next && hasStaticBatches) || (!next && !hasStaticBatches && !this._spotlightLineKey)) {
        this.rebuildScene();
        return;
      }
    }
    this.requestRender();
  }

  _getThemePalette(themeOverride = null) {
    const attr = themeOverride || (typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : 'cream');
    const isLight = attr === 'cream' || attr === 'light';
    if (isLight) {
      // Sáng phòng sạch cân bằng chiều sâu 3D: hạ nhẹ sáng nền & fill để từng mặt khối máy trắng tách cạnh sắc nét
      return {
        isLight: true,
        bgHex: 0xdde3eb,
        fogDensity: 0.0011,
        gridHex: 0xaeb9c6,
        exposure: 1.06,
        envIntensity: 0.70,
        hemiSky: 0xedf3fa,
        hemiGround: 0x8d99a8,
        hemiInt: 0.58,
        keyHex: 0xfffbf4,
        keyInt: 1.52,
        rimHex: 0xcbe4f9,
        rimInt: 0.42,
        fillHex: 0xdce4ee,
        fillInt: 0.18
      };
    }
    return {
      isLight: false,
      bgHex: 0x131924,
      fogDensity: 0.0018,
      gridHex: 0x2c3648,
      exposure: 1.08,
      envIntensity: 0.84,
      hemiSky: 0xe6f0ff,
      hemiGround: 0x222938,
      hemiInt: 0.64,
      keyHex: 0xfff8ee,
      keyInt: 1.48,
      rimHex: 0x93c5fd,
      rimInt: 0.54,
      fillHex: 0xe2e8f0,
      fillInt: 0.30
    };
  }

  applyVisualTheme(themeOverride = null) {
    if (this.mode !== 'three' || !this.scene || !this.THREE) return;
    const pal = this._getThemePalette(themeOverride);
    const tier = this._getGraphicsTier();
    const isStudio = tier !== 'eco';
    const isUltra = tier === 'ultra';
    if (this.scene.background && typeof this.scene.background.setHex === 'function') {
      this.scene.background.setHex(pal.bgHex);
    } else {
      this.scene.background = new this.THREE.Color(pal.bgHex);
    }
    if (isStudio) {
      const fogDensity = pal.fogDensity * (isUltra ? 1.12 : 1.0);
      if (!this._cachedFog) {
        this._cachedFog = new this.THREE.FogExp2(pal.bgHex, fogDensity);
      } else {
        this._cachedFog.color.setHex(pal.bgHex);
        this._cachedFog.density = fogDensity;
      }
      if (this.scene.fog !== this._cachedFog) {
        this.scene.fog = this._cachedFog;
      }
    } else if (this.scene.fog !== null) {
      this.scene.fog = null;
    }
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = pal.envIntensity * (isUltra ? 1.16 : 1.0);
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = pal.exposure * (isUltra ? 1.04 : 1.0);
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(pal.hemiSky);
      this.hemiLight.groundColor.setHex(pal.hemiGround);
      this.hemiLight.intensity = pal.hemiInt;
    }
    if (this.keyLight) {
      this.keyLight.color.setHex(pal.keyHex);
      this.keyLight.intensity = pal.keyInt * (isUltra ? 1.06 : 1.0);
    }
    if (this.rimLight) {
      this.rimLight.color.setHex(pal.rimHex);
      this.rimLight.intensity = pal.rimInt * (isUltra ? 1.15 : 1.0);
    }
    if (this.fillLight) {
      this.fillLight.color.setHex(pal.fillHex);
      this.fillLight.intensity = pal.fillInt;
    }
    this._syncCleanroomCeilingVisibility();
    this.requestRender();
  }

  applyGraphicsQuality() {
    if (this.mode !== 'three' || !this.renderer) return;
    const tier = this._getGraphicsTier();
    const shadowsOn = tier !== 'eco';
    this.renderer.shadowMap.enabled = shadowsOn;
    if (this.keyLight) this.keyLight.castShadow = shadowsOn;
    this.applyVisualTheme();
    this._fitShadowCameraToFactory();
    this._syncCleanroomCeilingVisibility();
    this.resize();
  }

  _getMat(hexColor, state = 'full', selected = false, opacityOverride = null) {
    const key = `${hexColor}|${state}|${selected ? 1 : 0}|${opacityOverride ?? ''}`;
    if (this.matCache.has(key)) return this.matCache.get(key);

    const THREE = this.THREE;
    let mat;
    if (state === 'ghost') {
      // Chế độ Kính mờ X-Ray khi Isolate phần khác
      mat = new THREE.MeshBasicMaterial({
        color: 0x64748b,
        transparent: true,
        opacity: 0.10,
        depthWrite: false
      });
    } else {
      const col = new THREE.Color(selected ? '#38bdf8' : hexColor);
      mat = new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.44,
        metalness: 0.18,
        emissive: selected ? new THREE.Color('#0369a1') : new THREE.Color(0x000000),
        transparent: opacityOverride !== null,
        opacity: opacityOverride ?? 1.0
      });
    }
    mat.userData = mat.userData || {};
    mat.userData._sharedCached = true;
    this.matCache.set(key, mat);
    return mat;
  }

  _getBasicMat(hexColor, opacity = 1.0, depthWrite = true) {
    const isTrans = opacity < 0.999 || !depthWrite;
    const key = `basic|${hexColor}|${Number(opacity).toFixed(3)}|${depthWrite ? 1 : 0}`;
    if (this.matCache.has(key)) return this.matCache.get(key);
    const mat = new this.THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: isTrans,
      opacity,
      depthWrite
    });
    mat.userData = { _sharedCached: true };
    this.matCache.set(key, mat);
    return mat;
  }

  _buildBadgeCanvasMaterial(THREE, text, accentHex = '#38bdf8') {
    const str = String(text || '');
    const cvsW = Math.max(240, Math.min(360, 108 + str.length * 14));
    const scaleX = (cvsW / 240) * 0.82;
    if (typeof document === 'undefined') {
      const mat = new THREE.SpriteMaterial({ color: accentHex, transparent: true, depthTest: false });
      return { mat, scaleX };
    }
    const cvs = document.createElement('canvas');
    cvs.width = cvsW;
    cvs.height = 72;
    const ctx = cvs.getContext('2d');
    ctx.fillStyle = 'rgba(13, 20, 32, 0.90)';
    ctx.beginPath();
    ctx.roundRect(6, 6, cvsW - 12, 60, 18);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(32, 36, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 25px "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, 50, 37, cvsW - 64);

    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    return { mat, scaleX };
  }

  _getOrCreateCachedBadge(THREE, text, accentHex = '#38bdf8') {
    if (!this._opLabelCache) this._opLabelCache = new Map();
    const key = `B|${text}|${accentHex}`;
    let cached = this._opLabelCache.get(key);
    if (cached) {
      this._opLabelCache.delete(key);
      this._opLabelCache.set(key, cached);
      return cached;
    }
    const built = this._buildBadgeCanvasMaterial(THREE, text, accentHex);
    built.mat.userData = built.mat.userData || {};
    built.mat.userData._sharedCached = true;
    if (built.mat.map) {
      built.mat.map.userData = built.mat.map.userData || {};
      built.mat.map.userData._sharedCached = true;
    }
    // Giới hạn bộ đệm LRU <= 640 nhãn; nếu vật liệu bị đẩy ra vẫn đang gắn trên Sprite sống trong cảnh,
    // chuyển cờ _sharedCached = false để _clearRootGroup() thu hồi sau thay vì dispose sớm gây đen nhãn!
    let mountedMats = null;
    while (this._opLabelCache.size >= 640) {
      const oldestKey = this._opLabelCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldRec = this._opLabelCache.get(oldestKey);
      this._opLabelCache.delete(oldestKey);
      if (oldRec?.mat) {
        if (!mountedMats) {
          mountedMats = new Set();
          for (const sp of this._floatingLabelSprites || []) {
            if (sp?.material) mountedMats.add(sp.material);
            if (sp?.userData?._staticMatSaved) mountedMats.add(sp.userData._staticMatSaved);
          }
        }
        if (oldRec.mat.map) oldRec.mat.map.userData._sharedCached = false;
        oldRec.mat.userData._sharedCached = false;
        if (!mountedMats.has(oldRec.mat)) {
          oldRec.mat.map?.dispose?.();
          oldRec.mat.dispose?.();
        }
      }
    }
    this._opLabelCache.set(key, built);
    return built;
  }

  _createBadgeSprite(THREE, text, accentHex = '#38bdf8', yPos = 1.94) {
    const cached = this._getOrCreateCachedBadge(THREE, text, accentHex);
    const mat = cached.mat || cached;
    const scaleX = cached.scaleX || 0.82;
    const sp = new THREE.Sprite(mat);
    sp.position.set(0, yPos, 0);
    sp.scale.set(scaleX, 0.25, 1);
    sp.userData.badgeText = text;
    sp.userData.baseScaleX = scaleX;
    sp.userData.isFloatingLabel = true;
    sp.visible = this.showFloatingLabels !== false;
    return sp;
  }

  updatePalletLiveBadge(partId, text, accentHex = '#facc15', yPos = 0.56) {
    const THREE = this.THREE;
    const entry = this.partGroups?.get(partId);
    if (!THREE || !entry?.group) return;
    const grp = entry.group;
    let sp = grp.children.find(o => o.userData?.isFlowBadge) || grp.children.find(o => o.userData?.isDynamicPalletBadge);
    const liveKey = `${text}|${accentHex}`;

    if (!sp) {
      const built = this._getOrCreateCachedBadge(THREE, text, accentHex);
      sp = new THREE.Sprite(built.mat);
      sp.position.set(0, yPos, 0);
      sp.scale.set(built.scaleX, 0.25, 1);
      sp.userData.isDynamicPalletBadge = true;
      sp.userData.isFloatingLabel = true;
      sp.userData._lodPartId = partId;
      sp.userData.baseLocalY = yPos;
      sp.userData.liveBadgeKey = liveKey;
      sp.visible = this._shouldShowFloatingLabelSprite(sp);
      grp.add(sp);
      if (Array.isArray(this._floatingLabelSprites)) {
        this._floatingLabelSprites.push(sp);
      }
      return;
    }

    if (!sp.userData._lodPartId) sp.userData._lodPartId = partId;
    sp.visible = this._shouldShowFloatingLabelSprite(sp);
    sp.position.y = Math.max(sp.userData.baseLocalY || 0.45, yPos);
    if (sp.userData.liveBadgeKey === liveKey) return;

    if (sp.userData.isFlowBadge && !sp.userData._staticMatSaved) {
      sp.userData._staticMatSaved = sp.material;
      sp.userData._staticScaleX = sp.scale.x;
    } else if (sp.material && !sp.material.userData?._sharedCached) {
      sp.material.map?.dispose?.();
      sp.material.dispose?.();
    }

    const built = this._getOrCreateCachedBadge(THREE, text, accentHex);
    sp.material = built.mat;
    sp.scale.set(built.scaleX, 0.25, 1);
    sp.userData.liveBadgeKey = liveKey;
  }

  resetPalletLiveBadges() {
    if (!this.partGroups) return;
    for (const entry of this.partGroups.values()) {
      const grp = entry?.group;
      if (!grp) continue;
      for (let i = grp.children.length - 1; i >= 0; i--) {
        const ch = grp.children[i];
        if (ch.userData?.isDynamicPalletBadge) {
          if (ch.material && !ch.material.userData?._sharedCached) {
            ch.material.map?.dispose?.();
            ch.material.dispose?.();
          }
          grp.remove(ch);
        } else if (ch.userData?.isFlowBadge && ch.userData._staticMatSaved) {
          if (ch.material && ch.material !== ch.userData._staticMatSaved && !ch.material.userData?._sharedCached) {
            ch.material.map?.dispose?.();
            ch.material.dispose?.();
          }
          ch.material = ch.userData._staticMatSaved;
          if (ch.userData._staticScaleX) ch.scale.x = ch.userData._staticScaleX;
          delete ch.userData.liveBadgeKey;
          delete ch.userData._staticMatSaved;
          delete ch.userData._staticScaleX;
        }
      }
    }
  }

  _buildStackBadgeMeta(parts) {
    const meta = new Map();
    if (!Array.isArray(parts) || !parts.length) return meta;

    const pallets = parts.filter(p => p && p.id !== '__ghost__' && isPalletLikePart(p));
    const containers = parts.filter(p => p && p.id !== '__ghost__' && !isPalletLikePart(p) && isContainerCapablePart(p));

    // 1. Gắn các thùng/khay con đang đặt trên mặt Pallet để ẩn nhãn nổi thừa trên từng thùng con
    const childMaxTopByPalId = new Map();
    for (const c of containers) {
      const lvC = c.levelId || 'lv-1';
      const cz = Number(c.z || 0);
      let hostPal = null;
      if (c.supportPartId) {
        hostPal = pallets.find(p => p.id === c.supportPartId) || null;
      }
      if (!hostPal) {
        for (const p of pallets) {
          if ((p.levelId || 'lv-1') !== lvC) continue;
          const pz = Number(p.z || 0);
          if (cz < pz + 55) continue;
          const halfSpan = Math.max(Number(p.l || 1200), Number(p.w || 1000)) * 0.56;
          if (Math.abs(c.x - p.x) <= halfSpan && Math.abs(c.y - p.y) <= halfSpan) {
            hostPal = p;
            break;
          }
        }
      }
      if (hostPal) {
        meta.set(c.id, { hideLinkBadge: true, hideFlowBadge: true, onPalletId: hostPal.id });
        const cTopMm = cz + Number(c.h || 300);
        const prev = childMaxTopByPalId.get(hostPal.id) || 0;
        if (cTopMm > prev) childMaxTopByPalId.set(hostPal.id, cTopMm);
      }
    }

    // 2. Xử lý các cột Pallet xếp chồng (1 tầng có nhiều lớp thùng hoặc 2+ tầng Pallet) -> nâng & giãn cách nhãn nổi tuyệt đối không đè nhau!
    for (const pal of pallets) {
      const lvP = pal.levelId || 'lv-1';
      const colStack = pallets
        .filter(o => (o.levelId || 'lv-1') === lvP && Math.hypot(o.x - pal.x, o.y - pal.y) <= 480)
        .sort((a, b) => (Number(a.z || 0) - Number(b.z || 0)) || String(a.id).localeCompare(String(b.id)));
      const stackIdx = colStack.indexOf(pal);
      let colMaxTopMm = Number(pal.z || 0) + Number(pal.h || 150);
      for (const sp of colStack) {
        const spTop = Math.max(
          Number(sp.z || 0) + Number(sp.h || 150),
          childMaxTopByPalId.get(sp.id) || 0
        );
        if (spTop > colMaxTopMm) colMaxTopMm = spTop;
      }
      const palBaseZ = Number(pal.z || 0);
      const palOwnTopMm = Math.max(palBaseZ + Number(pal.h || 150), childMaxTopByPalId.get(pal.id) || 0);
      const flowBadgeLocalY = colStack.length > 1
        ? Math.max((palOwnTopMm - palBaseZ) * MM_TO_M + 0.22, (colMaxTopMm - palBaseZ) * MM_TO_M + 0.20 + stackIdx * 0.28)
        : Math.max(0.50, (palOwnTopMm - palBaseZ) * MM_TO_M + 0.24);

      meta.set(pal.id, {
        hideLinkBadge: colStack.length > 1 && stackIdx < colStack.length - 1,
        hideFlowBadge: false,
        flowBadgeLocalY,
        stackIdx,
        stackCount: colStack.length
      });
    }
    return meta;
  }

  _formatRoofInfoLine(part) {
    const tokens = [];
    const tCode = String(part.testCode || '').trim();
    if (tCode) {
      const hT = Number(part.handlingTimeSec || 1.2);
      const tT = Number(part.testTimeSec || 5.5);
      tokens.push(`TEST ${tCode} · ${hT}+${tT}s`);
    }
    if (part.autoInput) {
      const cyc = Number(part.inputCycleSec || 2.5);
      tokens.push(part.useJig ? `IN·JIG ${cyc}s` : `IN ${cyc}s/sp`);
    }
    if (!tCode && !part.autoInput && (part.stationCode || part.cycleTimeSec)) {
      const st = String(part.stationCode || '').trim();
      const ct = Number(part.cycleTimeSec || 0);
      if (st && ct > 0) tokens.push(`${st} · C.T ${ct}s`);
      else if (st) tokens.push(st);
      else if (ct > 0) tokens.push(`C.T ${ct}s`);
    }
    const fl = String(part.flowLabel || '').trim();
    if (fl) tokens.push(`FLOW: ${fl}`);
    if (part.linkedOpId) {
      const linkedOp = this.store?.getPart ? this.store.getPart(part.linkedOpId) : (this.store?.factory?.parts || []).find(x => x.id === part.linkedOpId);
      if (linkedOp) {
        const opTag = linkedOp.opRole === 'input' ? 'IN' : linkedOp.opRole === 'output' ? 'OUT' : linkedOp.opRole === 'packing' ? 'PACK' : (linkedOp.stationCode || 'OP');
        tokens.push(`OP: ${opTag}`);
      }
    }
    return tokens.join('  |  ');
  }

  _createRoofPlaqueMesh(THREE, part, L, W, H, builtRoot = null, state = 'full') {
    const roofName = String(part.roofLabel || '').trim();
    if (!roofName) return null;
    if (!this._roofPlaqueCache) this._roofPlaqueCache = new Map();

    const infoLine = this._formatRoofInfoLine(part);
    const tCode = String(part.testCode || '').trim();
    const accentHex = tCode ? '#f472b6' : (part.assetId === 'MCH_LOADER_IN_01' ? '#22d3ee' : '#38bdf8');

    const alignAlongZ = W > L * 1.18;
    const rawUserRot = Number(part.roofLabelRot || 0);
    const userRotDeg = Number.isFinite(rawUserRot) ? (((rawUserRot % 360) + 360) % 360) : 0;
    const baseRotRad = alignAlongZ ? Math.PI * 0.5 : 0;
    const finalRotY = baseRotRad - (userRotDeg * Math.PI) / 180;
    const cosR = Math.abs(Math.cos(finalRotY));
    const sinR = Math.abs(Math.sin(finalRotY));
    const spanAlongText = Math.max(0.42, L * cosR + W * sinR);
    const spanAcrossText = Math.max(0.30, L * sinR + W * cosR);
    const plaqueW = Math.max(0.46, Math.min(2.80, spanAlongText * 0.86));
    const plaqueH = Math.max(0.24, Math.min(1.30, Math.min(spanAcrossText * 0.76, plaqueW * 0.50)));

    let roofTopY = H;
    if (builtRoot) {
      const bb = new THREE.Box3().setFromObject(builtRoot);
      if (!bb.isEmpty() && Number.isFinite(bb.max.y)) {
        roofTopY = Math.max(roofTopY, bb.max.y);
      }
    }

    const cacheKey = `RP|${roofName}|${infoLine}|${accentHex}`;
    let mat = this._roofPlaqueCache.get(cacheKey);
    if (!mat) {
      if (typeof document === 'undefined') {
        mat = new THREE.MeshBasicMaterial({
          color: '#0f172a',
          side: THREE.DoubleSide
        });
      } else {
        const cvs = document.createElement('canvas');
        cvs.width = 512;
        cvs.height = 256;
        const ctx = cvs.getContext('2d');

        // Mặt bảng phẳng công nghiệp 512x256 tối ưu 80% VRAM trên GPU tích hợp mà vẫn sắc nét
        ctx.fillStyle = 'rgba(11, 19, 34, 0.96)';
        ctx.beginPath();
        ctx.roundRect(7, 7, 498, 242, 17);
        ctx.fill();

        ctx.lineWidth = 5;
        ctx.strokeStyle = accentHex;
        ctx.stroke();

        ctx.fillStyle = accentHex;
        for (const [rx, ry] of [[24, 24], [488, 24], [24, 232], [488, 232]]) {
          ctx.beginPath();
          ctx.arc(rx, ry, 4, 0, Math.PI * 2);
          ctx.fill();
        }

        let titleFontPx = infoLine ? 62 : 74;
        ctx.font = `800 ${titleFontPx}px "Segoe UI", Arial, sans-serif`;
        while (titleFontPx > 27 && ctx.measureText(roofName).width > 450) {
          titleFontPx -= 3;
          ctx.font = `800 ${titleFontPx}px "Segoe UI", Arial, sans-serif`;
        }

        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(roofName, 256, infoLine ? 98 : 128);

        if (infoLine) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(48, 157);
          ctx.lineTo(464, 157);
          ctx.stroke();

          let subFontPx = 31;
          ctx.font = `700 ${subFontPx}px "Segoe UI", Arial, sans-serif`;
          while (subFontPx > 17 && ctx.measureText(infoLine).width > 450) {
            subFontPx -= 2;
            ctx.font = `700 ${subFontPx}px "Segoe UI", Arial, sans-serif`;
          }
          ctx.fillStyle = accentHex;
          ctx.fillText(infoLine, 256, 198);
        }

        const tex = new THREE.CanvasTexture(cvs);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.anisotropy = 2;
        mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2
        });
      }
      mat.userData = mat.userData || {};
      mat.userData._sharedCached = true;
      if (mat.map) { mat.map.userData = mat.map.userData || {}; mat.map.userData._sharedCached = true; }
      let mountedMats = null;
      while (this._roofPlaqueCache.size >= 320) {
        const oldK = this._roofPlaqueCache.keys().next().value;
        if (oldK === undefined) break;
        const oldM = this._roofPlaqueCache.get(oldK);
        this._roofPlaqueCache.delete(oldK);
        if (oldM) {
          if (!mountedMats) mountedMats = this._collectMountedRootMaterials();
          oldM.userData._sharedCached = false;
          if (oldM.map) oldM.map.userData._sharedCached = false;
          if (!mountedMats.has(oldM)) {
            oldM.map?.dispose?.();
            oldM.dispose?.();
          }
        }
      }
      this._roofPlaqueCache.set(cacheKey, mat);
    }

    if (!this.unitPlane) {
      this.unitPlane = new THREE.PlaneGeometry(1, 1);
      this.unitPlane.rotateX(-Math.PI / 2);
      this.unitPlane.userData._sharedCached = true;
    }
    const mesh = new THREE.Mesh(this.unitPlane, mat);
    mesh.scale.set(plaqueW, 1, plaqueH);
    mesh.position.set(0, roofTopY + 0.012, 0);
    mesh.rotation.y = finalRotY;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    mesh.userData = {
      partId: part.id,
      isRoofPlaque: true,
      roofTitle: roofName,
      roofInfo: infoLine,
      alignedAlongZ: alignAlongZ,
      roofLabelRot: userRotDeg
    };
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  _collectMountedRootMaterials() {
    const mounted = new Set();
    if (this.rootGroup) {
      this.rootGroup.traverse((obj) => {
        const m = obj?.material;
        if (Array.isArray(m)) {
          for (const sub of m) if (sub) mounted.add(sub);
        } else if (m) {
          mounted.add(m);
        }
        if (obj?.userData?._staticMatSaved) mounted.add(obj.userData._staticMatSaved);
      });
    }
    return mounted;
  }

  /**
   * Vẽ chữ sơn stencil phẳng trực tiếp lên mặt Sàn, Ô Vạch 5S hoặc Lối đi Vàng (giống chữ trên nóc máy!)
   */
  _createFloorStencilMesh(THREE, rawText, opts = {}) {
    const text = String(rawText || '').trim();
    if (!text) return null;
    if (!this._floorStencilCache) this._floorStencilCache = new Map();

    const accent = opts.accent || '#facc15';
    const textColor = opts.textColor || '#f8fafc';
    const bgFill = opts.bgFill || 'rgba(11, 19, 34, 0.72)';
    const maxW = Math.max(0.45, opts.maxW || 2.4);
    const maxD = Math.max(0.24, opts.maxD || 0.72);
    const rotDeg = Number(opts.rotDeg || 0);
    const isVert = ((Math.abs(rotDeg) % 180) === 90);
    const availW = isVert ? maxD : maxW;
    const availH = isVert ? maxW : maxD;

    const planeW = Math.max(0.42, Math.min(availW * 0.90, 5.2));
    const planeH = Math.max(0.18, Math.min(availH * 0.78, planeW * 0.28, 1.05));

    const cacheKey = `FS|${text}|${accent}|${textColor}|${bgFill}`;
    let mat = this._floorStencilCache.get(cacheKey);
    if (!mat) {
      if (typeof document === 'undefined') {
        mat = new THREE.MeshBasicMaterial({
          color: accent,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide
        });
      } else {
        const cvs = document.createElement('canvas');
        cvs.width = 1024;
        cvs.height = 256;
        const ctx = cvs.getContext('2d');
        ctx.clearRect(0, 0, 1024, 256);

        ctx.fillStyle = bgFill;
        ctx.beginPath();
        ctx.roundRect(14, 18, 996, 220, 28);
        ctx.fill();

        ctx.lineWidth = 10;
        ctx.strokeStyle = accent;
        ctx.stroke();

        ctx.fillStyle = accent;
        ctx.fillRect(38, 62, 14, 132);
        ctx.fillRect(972, 62, 14, 132);

        const displayTxt = text.toUpperCase();
        let fontPx = 112;
        ctx.font = `800 ${fontPx}px "Segoe UI", Arial, sans-serif`;
        while (fontPx > 42 && ctx.measureText(displayTxt).width > 880) {
          fontPx -= 6;
          ctx.font = `800 ${fontPx}px "Segoe UI", Arial, sans-serif`;
        }
        ctx.fillStyle = textColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayTxt, 512, 130);

        const tex = new THREE.CanvasTexture(cvs);
        if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.anisotropy = 4;
        mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.96,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          side: THREE.DoubleSide
        });
      }
      mat.userData = mat.userData || {};
      mat.userData._sharedCached = true;
      if (mat.map) { mat.map.userData = mat.map.userData || {}; mat.map.userData._sharedCached = true; }
      let mountedMats = null;
      while (this._floorStencilCache.size >= 320) {
        const oldK = this._floorStencilCache.keys().next().value;
        if (oldK === undefined) break;
        const oldM = this._floorStencilCache.get(oldK);
        this._floorStencilCache.delete(oldK);
        if (oldM) {
          if (!mountedMats) mountedMats = this._collectMountedRootMaterials();
          oldM.userData._sharedCached = false;
          if (oldM.map) oldM.map.userData._sharedCached = false;
          if (!mountedMats.has(oldM)) {
            oldM.map?.dispose?.();
            oldM.dispose?.();
          }
        }
      }
      this._floorStencilCache.set(cacheKey, mat);
    }

    if (!this._unitPlaneXY) {
      this._unitPlaneXY = new THREE.PlaneGeometry(1, 1);
      this._unitPlaneXY.userData._sharedCached = true;
    }
    const mesh = new THREE.Mesh(this._unitPlaneXY, mat);
    mesh.scale.set(planeW, planeH, 1);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.x = -Math.PI * 0.5;
    if (rotDeg) mesh.rotation.y = -(rotDeg * Math.PI) / 180;
    mesh.renderOrder = 2;
    mesh.userData = { isFloorStencil: true, stencilText: text };
    return mesh;
  }

  _buildSmtFeederBank3D(THREE, part, L, W) {
    if (!this._smtFeederShared) {
      const mark = (o) => { o.userData = { _sharedCached: true }; return o; };
      this._smtFeederShared = {
        railMat: mark(new THREE.MeshStandardMaterial({ color: 0x26303d, metalness: 0.45, roughness: 0.38 })),
        aluMat: mark(new THREE.MeshStandardMaterial({ color: 0xd0d7e0, metalness: 0.86, roughness: 0.22 })),
        reelBlueMat: mark(new THREE.MeshStandardMaterial({ color: 0x1d63c4, metalness: 0.18, roughness: 0.34 })),
        reelWhiteMat: mark(new THREE.MeshStandardMaterial({ color: 0xeaf0f6, metalness: 0.08, roughness: 0.40 })),
        tapeDarkMat: mark(new THREE.MeshStandardMaterial({ color: 0x181c22, metalness: 0.12, roughness: 0.62 })),
        boxGeo: mark(new THREE.BoxGeometry(1, 1, 1)),
        reelGeo: mark(new THREE.CylinderGeometry(0.095, 0.095, 0.018, 16)),
        coreGeo: mark(new THREE.CylinderGeometry(0.038, 0.038, 0.024, 12))
      };
    }
    const sh = this._smtFeederShared;
    const grp = new THREE.Group();
    grp.name = 'acc_smt_feeder_banks';
    const bankLen = Math.min(1.56, Math.max(0.80, L * 0.84));
    const sideSpecs = [];
    if (part.smtFeederFront) sideSpecs.push(1);
    if (part.smtFeederRear) sideSpecs.push(-1);

    for (const sSign of sideSpecs) {
      const bankZ = sSign * (W * 0.5 + 0.17);
      const rail = new THREE.Mesh(sh.boxGeo, sh.railMat);
      rail.scale.set(bankLen, 0.18, 0.26);
      rail.position.set(0, 0.72, bankZ);
      rail.castShadow = true;
      rail.receiveShadow = true;
      grp.add(rail);

      const leg = new THREE.Mesh(sh.boxGeo, sh.railMat);
      leg.scale.set(bankLen * 0.90, 0.62, 0.16);
      leg.position.set(0, 0.31, bankZ);
      leg.castShadow = true;
      grp.add(leg);

      const bar = new THREE.Mesh(sh.boxGeo, sh.aluMat);
      bar.scale.set(bankLen + 0.02, 0.028, 0.032);
      bar.position.set(0, 0.82, bankZ - sSign * 0.10);
      grp.add(bar);

      const nReels = 10;
      for (let i = 0; i < nReels; i++) {
        const rx = ((i / (nReels - 1)) - 0.5) * (bankLen - 0.16);
        const rMat = i % 3 === 0 ? sh.reelWhiteMat : (i % 2 === 0 ? sh.reelBlueMat : sh.tapeDarkMat);
        const reel = new THREE.Mesh(sh.reelGeo, rMat);
        reel.rotation.z = Math.PI * 0.5;
        reel.position.set(rx, 0.76, bankZ + sSign * 0.09);
        reel.castShadow = true;
        grp.add(reel);

        const core = new THREE.Mesh(sh.coreGeo, sh.aluMat);
        core.rotation.z = Math.PI * 0.5;
        core.position.set(rx, 0.76, bankZ + sSign * 0.09);
        grp.add(core);
      }
    }
    return grp;
  }

  _buildGlueTankRack3D(THREE, part, L, W) {
    if (!this._glueTankShared) {
      const mark = (o) => { o.userData = { _sharedCached: true }; return o; };
      this._glueTankShared = {
        caddyMat: mark(new THREE.MeshStandardMaterial({ color: 0x222c3c, metalness: 0.36, roughness: 0.40 })),
        whiteBottleMat: mark(new THREE.MeshStandardMaterial({ color: 0xf4f6f9, metalness: 0.06, roughness: 0.28 })),
        labelBandMat: mark(new THREE.MeshStandardMaterial({ color: 0x0ea5e9, metalness: 0.08, roughness: 0.34 })),
        rubberMat: mark(new THREE.MeshStandardMaterial({ color: 0x141820, metalness: 0.12, roughness: 0.68 })),
        metalMat: mark(new THREE.MeshStandardMaterial({ color: 0xd4dae2, metalness: 0.88, roughness: 0.20 })),
        brassMat: mark(new THREE.MeshStandardMaterial({ color: 0xd4a438, metalness: 0.86, roughness: 0.24 })),
        blueRegMat: mark(new THREE.MeshStandardMaterial({ color: 0x1d63d2, metalness: 0.18, roughness: 0.32 })),
        ptfeTubeMat: mark(new THREE.MeshStandardMaterial({ color: 0xeef4fa, metalness: 0.04, roughness: 0.22, transparent: true, opacity: 0.74 })),
        bottleCylGeo: mark(new THREE.CylinderGeometry(0.071, 0.071, 0.38, 20)),
        domeGeo: mark(new THREE.SphereGeometry(0.071, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        bandGeo: mark(new THREE.CylinderGeometry(0.0725, 0.0725, 0.085, 20)),
        bootGeo: mark(new THREE.CylinderGeometry(0.073, 0.074, 0.040, 18)),
        capGeo: mark(new THREE.CylinderGeometry(0.032, 0.036, 0.046, 16)),
        boxGeo: mark(new THREE.BoxGeometry(1, 1, 1)),
        cylGeo: mark(new THREE.CylinderGeometry(1, 1, 1, 12))
      };
    }
    const sh = this._glueTankShared;
    const grp = new THREE.Group();
    grp.name = 'acc_glue_tanks_4';
    const sideSign = part.glueTankSide === 'left' ? -1 : 1;
    const rackX = sideSign * (L * 0.5 + 0.135);
    const rackZ = -0.02;

    const mkBox = (sx, sy, sz, x, y, z, mat) => {
      const m = new THREE.Mesh(sh.boxGeo, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
      return m;
    };

    const caddyDepth = 0.68;
    const caddyWidth = 0.195;
    mkBox(caddyWidth, 0.024, caddyDepth, rackX, 0.012, rackZ, sh.caddyMat);
    mkBox(caddyWidth + 0.012, 0.056, 0.014, rackX, 0.034, rackZ - caddyDepth * 0.5, sh.caddyMat);
    mkBox(caddyWidth + 0.012, 0.056, 0.014, rackX, 0.034, rackZ + caddyDepth * 0.5, sh.caddyMat);
    mkBox(0.014, 0.056, caddyDepth, rackX + sideSign * caddyWidth * 0.5, 0.034, rackZ, sh.caddyMat);
    mkBox(0.014, 0.28, 0.016, rackX + sideSign * caddyWidth * 0.5, 0.17, rackZ - caddyDepth * 0.44, sh.caddyMat);
    mkBox(0.014, 0.28, 0.016, rackX + sideSign * caddyWidth * 0.5, 0.17, rackZ + caddyDepth * 0.44, sh.caddyMat);
    mkBox(0.014, 0.022, caddyDepth * 0.92, rackX + sideSign * caddyWidth * 0.5, 0.29, rackZ, sh.caddyMat);

    const stepZ = 0.162;
    for (let i = 0; i < 4; i++) {
      const bz = rackZ + (i - 1.5) * stepZ;
      const boot = new THREE.Mesh(sh.bootGeo, sh.rubberMat);
      boot.position.set(rackX, 0.044, bz);
      boot.castShadow = true;
      grp.add(boot);

      const body = new THREE.Mesh(sh.bottleCylGeo, sh.whiteBottleMat);
      body.position.set(rackX, 0.235, bz);
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);

      const band = new THREE.Mesh(sh.bandGeo, sh.labelBandMat);
      band.position.set(rackX, 0.265, bz);
      grp.add(band);

      const dome = new THREE.Mesh(sh.domeGeo, sh.whiteBottleMat);
      dome.position.set(rackX, 0.424, bz);
      dome.castShadow = true;
      grp.add(dome);

      const cap = new THREE.Mesh(sh.capGeo, sh.metalMat);
      cap.position.set(rackX, 0.505, bz);
      cap.castShadow = true;
      grp.add(cap);

      const fit = new THREE.Mesh(sh.cylGeo, sh.brassMat);
      fit.scale.set(0.011, 0.028, 0.011);
      fit.position.set(rackX, 0.540, bz);
      grp.add(fit);

      const archPts = [
        new THREE.Vector3(rackX, 0.552, bz),
        new THREE.Vector3(rackX - sideSign * 0.04, 0.82, bz * 0.65),
        new THREE.Vector3(sideSign * (L * 0.36), 1.24, -0.06)
      ];
      const curve = new THREE.CatmullRomCurve3(archPts);
      const tubeGeo = new THREE.TubeGeometry(curve, 12, 0.0045, 7, false);
      const tubeMesh = new THREE.Mesh(tubeGeo, sh.ptfeTubeMat);
      grp.add(tubeMesh);
    }

    mkBox(0.036, 0.052, 0.088, rackX - sideSign * 0.055, 0.56, rackZ, sh.metalMat);
    const regKnob = new THREE.Mesh(sh.cylGeo, sh.blueRegMat);
    regKnob.scale.set(0.015, 0.030, 0.015);
    regKnob.position.set(rackX - sideSign * 0.055, 0.60, rackZ);
    grp.add(regKnob);
    const gauge = new THREE.Mesh(sh.cylGeo, sh.whiteBottleMat);
    gauge.scale.set(0.020, 0.014, 0.020);
    gauge.rotation.x = Math.PI * 0.5;
    gauge.position.set(rackX - sideSign * 0.055, 0.56, rackZ + 0.050);
    grp.add(gauge);

    mergeConveyorStaticMeshes(
      THREE,
      grp,
      `glue_tank|${L.toFixed(3)}|${W.toFixed(3)}|${part.glueTankSide === 'left' ? 'L' : 'R'}`
    );
    return grp;
  }

  reparentPartGroupToLevel(partId, levelId, liveXMm = null, liveYMm = null) {
    if (this.mode !== 'three' || !partId || !levelId) return;
    const entry = this.partGroups?.get(partId);
    if (!entry?.group) return;
    const p = entry.part || this.store?.getPart?.(partId);
    const px = Number.isFinite(liveXMm) ? liveXMm : p?.x;
    const py = Number.isFinite(liveYMm) ? liveYMm : p?.y;
    const qpx = Number.isFinite(px) ? Math.round(px) : 0;
    const qpy = Number.isFinite(py) ? Math.round(py) : 0;
    const buildGen = this._buildGen || 0;
    let wsId = null;
    if (p && this.store?.resolveWorkshopIdForPoint) {
      if (
        entry._wsCacheLv === levelId &&
        entry._wsCacheQpx === qpx &&
        entry._wsCacheQpy === qpy &&
        entry._wsCacheBuildGen === buildGen
      ) {
        wsId = entry._wsCacheId;
      } else {
        wsId = this.store.resolveWorkshopIdForPoint(levelId, px, py);
        entry._wsCacheLv = levelId;
        entry._wsCacheQpx = qpx;
        entry._wsCacheQpy = qpy;
        entry._wsCacheBuildGen = buildGen;
        entry._wsCacheId = wsId;
      }
    }
    const targetGrp = this._getOrCreateWorkshopGroup(levelId, wsId);
    let visMode;
    if (p && this.store?.spatialScopeMode === 'workshop' && wsId && this.store?.getWorkshopDisplayMode) {
      visMode = this.store.getWorkshopDisplayMode(wsId);
    } else if (p && this.store?.getLevelDisplayMode) {
      visMode = this.store.getLevelDisplayMode(levelId);
    } else if (p && this.store?.getSpatialPointDisplayMode) {
      visMode = this.store.getSpatialPointDisplayMode(levelId, px, py);
    } else {
      visMode = this.store?.isLevelShown?.(levelId) ? 'full' : 'hidden';
    }
    const nextVis = visMode !== 'hidden';
    if (
      entry._lastLevelId === levelId &&
      entry._lastWorkshopId === wsId &&
      entry._lastVisible === nextVis &&
      entry.group.parent === targetGrp
    ) {
      return;
    }
    entry._lastLevelId = levelId;
    entry._lastWorkshopId = wsId;
    entry._lastVisible = nextVis;
    if (entry.group.parent !== targetGrp) {
      if (entry._batchedStaticSlots?.length) {
        this._hideBatchedStaticSlots(entry);
        this._scheduleRebuild?.();
      }
      targetGrp.add(entry.group);
    }
    entry.group.visible = nextVis;
    if (!this._simRaf) {
      this.markShadowDirty();
    }
  }

  markShadowDirty() {
    if (this.renderer?.shadowMap?.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  _isObjectChainVisible(obj) {
    let cur = obj;
    while (cur) {
      if (cur.visible === false) return false;
      cur = cur.parent;
    }
    return true;
  }

  _computeNonSpatialVisSig() {
    if (!this.store) return '';
    const lay = (this.store.layers || []).map(l => `${l.id}:${l.visible ? 1 : 0}`).join(',');
    const zns = (this.store.factory?.zones || []).map(z => `${z.id}:${z.visible === false ? 0 : 1}`).join(',');
    const lns = (this.store.factory?.lines || []).map(l => `${l.id}:${l.visible === false ? 0 : 1}`).join(',');
    const iso = this.store.isolateTarget ? `${this.store.isolateTarget.kind}:${this.store.isolateTarget.id}` : 'none';
    return `${this.store.hideWalls ? 1 : 0}|${this.store.cutawayWalls ? 1 : 0}|${this.store.xrayMode ? 1 : 0}|${iso}|${lay}|${zns}|${lns}`;
  }

  _buildElevatorUpperPortal3D(part, isSel = false) {
    const THREE = this.THREE;
    if (!THREE || !part || !this.store?.resolveElevatorLevels) return;
    const evInfo = this.store.resolveElevatorLevels(part);
    if (!evInfo?.toLevel || !evInfo?.fromLevel || evInfo.toLevel.id === evInfo.fromLevel.id) return;

    const portalLevels = Array.isArray(evInfo.portalLevels) && evInfo.portalLevels.length
      ? evInfo.portalLevels
      : [evInfo.toLevel];
    const hasIsolate = Boolean(this.store.isolateTarget);
    const L = Math.max(2.2, (part.l || 2580) * MM_TO_M);
    const W = Math.max(2.4, (part.w || 2800) * MM_TO_M);
    const portalH = 2.62;
    const hx = L * 0.5 - 0.075;
    const hz = W * 0.5 - 0.075;

    let pEntry = this.partGroups.get(part.id);
    if (!pEntry && part.id !== '__ghost__') {
      pEntry = { group: null, movableNodes: {}, part };
      this.partGroups.set(part.id, pEntry);
    }
    if (pEntry?.movableNodes) {
      pEntry.movableNodes.upperPortals = [];
    }

    for (const destLv of portalLevels) {
      if (!destLv) continue;
      const destMode = hasIsolate
        ? (this.store.getSpatialPointDisplayMode
            ? this.store.getSpatialPointDisplayMode(destLv.id, part.x, part.y)
            : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(destLv.id) : 'full'))
        : 'full';
      if (hasIsolate && (!this.store.isLevelShown(destLv.id) || destMode === 'hidden')) continue;
      const destInteractive = !this.store.floorPickerOpen &&
        (this.store.spatialScopeMode === 'workshop' ? true : (this.store.isLevelInteractive ? this.store.isLevelInteractive(destLv.id) : true));
      const isSelOnDest = destInteractive && this.store.selectedIds.has(part.id);

      const destElevMm = this.store.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(destLv.id)
        : (destLv.elevation || 0);
      const destY = destElevMm * MM_TO_M;

      const portalGrp = new THREE.Group();
      portalGrp.position.set(part.x * MM_TO_M, destY, part.y * MM_TO_M);
      portalGrp.rotation.y = -degToRad(part.rotDeg || 0);
      portalGrp.userData.partId = part.id;
      portalGrp.userData.isElevatorPortal = true;
      portalGrp.userData.portalLevelId = destLv.id;

      const frameMat = this._getMat('#334155', destMode, isSelOnDest || isSel);
      const sillMat = this._getMat('#eab308', destMode, isSelOnDest || isSel);
      const glassMat = destMode === 'ghost'
        ? this._getMat('#64748b', 'ghost', false)
        : new THREE.MeshStandardMaterial({
            color: (isSelOnDest || isSel) ? 0x38bdf8 : 0x7dd3fc,
            transparent: true,
            opacity: 0.22,
            roughness: 0.12,
            metalness: 0.15,
            depthWrite: false
          });

      const mkBox = (sx, sy, sz, px, py, pz, mat, pick = true) => {
        const m = new THREE.Mesh(this.unitBox, mat);
        m.scale.set(sx, sy, sz);
        m.position.set(px, py, pz);
        m.userData.partId = part.id;
        if (pick) this.pickables.push(m);
        portalGrp.add(m);
        return m;
      };

      // 4 cột cổng tầng trung gian/đích + 2 dầm ngang cửa vào/ra + ngưỡng vàng an toàn + vách kính chắn giếng thang 2 bên
      for (const sx of [-hx, hx]) {
        for (const sz of [-hz, hz]) {
          mkBox(0.14, portalH, 0.14, sx, portalH * 0.5, sz, frameMat);
        }
      }
      mkBox(L, 0.16, 0.15, 0, portalH - 0.08, -hz, frameMat);
      mkBox(L, 0.16, 0.15, 0, portalH - 0.08,  hz, frameMat);
      mkBox(0.10, 0.10, W - 0.14, -hx, portalH - 0.06, 0, frameMat);
      mkBox(0.10, 0.10, W - 0.14,  hx, portalH - 0.06, 0, frameMat);

      // Thanh ngưỡng vàng cảnh báo 2 đầu cửa vào/ra
      mkBox(L - 0.16, 0.022, 0.14, 0, 0.011, -hz, sillMat);
      mkBox(L - 0.16, 0.022, 0.14, 0, 0.011,  hz, sillMat);

      // 2 cổng chắn an toàn trượt dọc tại từng tầng (luôn đóng kín khi cabin đi ngang qua, chỉ trượt mở tại đúng tầng cabin dừng!)
      const mkUpperSafetyGate = (zPos) => {
        const gateGrp = new THREE.Group();
        gateGrp.position.set(0, 0, zPos);
        gateGrp.userData._basePos = { x: 0, y: 0, z: zPos };
        const barTop = new THREE.Mesh(this.unitBox, sillMat);
        barTop.scale.set(L - 0.24, 0.075, 0.045);
        barTop.position.set(0, 1.02, 0);
        const barMid = new THREE.Mesh(this.unitBox, frameMat);
        barMid.scale.set(L - 0.24, 0.055, 0.04);
        barMid.position.set(0, 0.54, 0);
        const stileL = new THREE.Mesh(this.unitBox, sillMat);
        stileL.scale.set(0.045, 0.96, 0.045);
        stileL.position.set(-(L * 0.5 - 0.16), 0.56, 0);
        const stileR = new THREE.Mesh(this.unitBox, sillMat);
        stileR.scale.set(0.045, 0.96, 0.045);
        stileR.position.set( (L * 0.5 - 0.16), 0.56, 0);
        gateGrp.add(barTop, barMid, stileL, stileR);
        portalGrp.add(gateGrp);
        return gateGrp;
      };
      const upperGateBack = mkUpperSafetyGate(-hz);
      const upperGateFront = mkUpperSafetyGate(hz);
      if (pEntry?.movableNodes) {
        pEntry.movableNodes.upperPortals.push({
          levelId: destLv.id,
          elevM: destY,
          gateFront: upperGateFront,
          gateBack: upperGateBack
        });
        if (destLv.id === evInfo.toLevel.id) {
          pEntry.movableNodes.upper_gate_front = upperGateFront;
          pEntry.movableNodes.upper_gate_back = upperGateBack;
          pEntry.movableNodes._upperPortalElevM = destY;
        }
      }

      // Vách kính bảo vệ 2 bên hông giếng thang
      mkBox(0.022, 1.26, W - 0.28, -hx, 0.65, 0, glassMat, false);
      mkBox(0.022, 1.26, W - 0.28,  hx, 0.65, 0, glassMat, false);
      mkBox(0.06, 0.05, W - 0.26, -hx, 1.29, 0, sillMat);
      mkBox(0.06, 0.05, W - 0.26,  hx, 1.29, 0, sillMat);

      // Nối liền 4 cột dẫn hướng giếng thang xuyên suốt tới tầng cao nhất (tự ẩn tức thì khi mở Tách tầng hoặc ẩn tầng gốc)
      const lowElevMm = evInfo.lowerLevel?.elevation || 0;
      const highElevMm = evInfo.upperLevel?.elevation || 0;
      const storySpanM = (highElevMm - lowElevMm) * MM_TO_M;
      const basePartH = Math.max(3.5, (part.h || 3880) * MM_TO_M);
      if (storySpanM > basePartH - 0.15 && destLv.id === evInfo.upperLevel?.id) {
        const gapM = storySpanM - (basePartH - 0.25);
        if (gapM > 0.08) {
          if (!this._elevShaftExtensions) this._elevShaftExtensions = [];
          const lowerLvId = evInfo.lowerLevel?.id || 'lv-1';
          const showExtNow = !this.store.floorPickerOpen &&
            (this.store.explodeProgress || 0) < 0.03 &&
            (this.store.isLevelShown ? this.store.isLevelShown(lowerLvId) : true);
          for (const sx of [-hx, hx]) {
            for (const sz of [-hz, hz]) {
              const extBox = mkBox(0.13, gapM, 0.13, sx, -gapM * 0.5, sz, frameMat, false);
              extBox.userData.isElevShaftExtension = true;
              extBox.userData.lowerLevelId = lowerLvId;
              extBox.visible = showExtNow;
              this._elevShaftExtensions.push(extBox);
            }
          }
        }
      }

      if (destMode === 'full') {
        const code = String(part.flowLabel || 'E1').trim() || 'E1';
        const spanTag = (evInfo.fromIndex && evInfo.toIndex) ? ` · T${evInfo.fromIndex}⇅T${evInfo.toIndex}` : '';
        const badge = this._createBadgeSprite(THREE, `🛗 ${code}${spanTag}`, '#8b5cf6', portalH + 0.30);
        badge.userData._lodKeepVisible = true;
        badge.userData._lodPartId = part.id;
        portalGrp.add(badge);
      }

      const destWsId = this.store.resolveWorkshopIdForPoint
        ? this.store.resolveWorkshopIdForPoint(destLv.id, part.x, part.y)
        : null;
      this._getOrCreateWorkshopGroup(destLv.id, destWsId).add(portalGrp);
    }
  }

  _buildTrashChuteUpperPortals3D(part, isSel = false) {
    const THREE = this.THREE;
    if (!THREE || !part || !isTrashChutePart(part)) return;
    const levelsArr = this.store?.factory?.levels || [];
    const span = resolveTrashChuteSpan(part, levelsArr);
    if (!Array.isArray(span.intakeLevels) || !span.intakeLevels.length) return;

    const hasIsolate = Boolean(this.store.isolateTarget);
    for (const destLv of span.intakeLevels) {
      if (!destLv?.id) continue;
      const destMode = hasIsolate
        ? (this.store.getSpatialPointDisplayMode
            ? this.store.getSpatialPointDisplayMode(destLv.id, part.x, part.y)
            : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(destLv.id) : 'full'))
        : 'full';
      if (hasIsolate && (!this.store.isLevelShown(destLv.id) || destMode === 'hidden')) continue;
      const destInteractive = !this.store.floorPickerOpen &&
        (this.store.spatialScopeMode === 'workshop' ? true : (this.store.isLevelInteractive ? this.store.isLevelInteractive(destLv.id) : true));
      const isSelOnDest = destInteractive && this.store.selectedIds.has(part.id);
      const destElevMm = this.store.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(destLv.id)
        : (Number(destLv.elevation) || 0);

      const portalGrp = new THREE.Group();
      portalGrp.position.set(part.x * MM_TO_M, destElevMm * MM_TO_M, part.y * MM_TO_M);
      portalGrp.rotation.y = -degToRad(part.rotDeg || 0);
      portalGrp.userData.partId = part.id;
      portalGrp.userData.isChutePortal = true;
      portalGrp.userData.portalLevelId = destLv.id;

      const intakeMesh = buildTrashChuteUpperIntakeMesh(THREE, part, {
        state: destMode,
        isSel: isSelOnDest || isSel,
        canPick: destMode === 'full' && (hasIsolate ? destInteractive : true),
        pickables: this.pickables,
        getMat: (c, st, sel, op) => this._getMat(c, st, sel, op),
        isTop: destLv.isTop
      });
      portalGrp.add(intakeMesh);

      const destWsId = this.store.resolveWorkshopIdForPoint
        ? this.store.resolveWorkshopIdForPoint(destLv.id, part.x, part.y)
        : null;
      this._getOrCreateWorkshopGroup(destLv.id, destWsId).add(portalGrp);
    }
  }

  _buildWaypointPinRadiusZone3D(THREE, part, isSel = false) {
    const grp = new THREE.Group();
    grp.name = 'waypoint_pin_radius_zone';
    const R = Math.max(0.4, Math.min(15, Number(part.pinRadiusM ?? part.traits?.waypoint_pin?.default_radius_m ?? 1.5) || 1.5));

    // Google-Maps-style translucent geofence disc on floor (non-pickable so objects inside radius stay directly clickable!)
    const discMat = new THREE.MeshBasicMaterial({
      color: isSel ? 0x38bdf8 : 0x3b82f6,
      transparent: true,
      opacity: isSel ? 0.22 : 0.14,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 56), discMat);
    disc.rotation.x = -Math.PI * 0.5;
    disc.position.y = 0.015;
    disc.renderOrder = 3;
    grp.add(disc);

    // Crisp outer perimeter ring
    const ringW = Math.min(0.055, Math.max(0.028, R * 0.025));
    const ringMat = new THREE.MeshBasicMaterial({
      color: isSel ? 0x38bdf8 : 0xef4444,
      transparent: true,
      opacity: isSel ? 0.92 : 0.78,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.08, R - ringW), R, 64), ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.017;
    ring.renderOrder = 4;
    grp.add(ring);

    // Subtle inner concentric radar guide ring
    if (R >= 0.9) {
      const innerR = R * 0.52;
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const innerRing = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.06, innerR - 0.02), innerR, 48), innerMat);
      innerRing.rotation.x = -Math.PI * 0.5;
      innerRing.position.y = 0.016;
      innerRing.renderOrder = 3;
      grp.add(innerRing);
    }

    return grp;
  }

  _attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, H, builtRoot = null, state = 'full') {
    if (!part || part.id === '__ghost__') return;
    if (isCrowdGroupPart(part)) {
      const code = String(part.crowdCode || part.flowLabel || 'G1').trim() || 'G1';
      const cnt = Math.max(1, Math.round(Number(part.crowdCount ?? 8) || 8));
      g.add(this._createBadgeSprite(THREE, `👥 ${code} · ×${cnt}`, '#0284c7', Math.max(1.92, H + 0.26)));
      return;
    }
    if (isWaypointPinPart(part)) {
      const code = String(part.pinCode || part.flowLabel || 'M1').trim() || 'M1';
      const rad = Math.max(0.4, Number(part.pinRadiusM ?? 1.5) || 1.5);
      const radTxt = Number.isInteger(rad) ? `${rad}m` : `${rad.toFixed(1)}m`;
      g.add(this._createBadgeSprite(THREE, `📍 ${code} · R=${radTxt}`, '#ef4444', Math.max(1.26, H + 0.20)));
      return;
    }
    if (isElevatorPart(part)) {
      const code = String(part.flowLabel || 'E1').trim() || 'E1';
      const evInfo = this.store?.resolveElevatorLevels?.(part);
      const spanTag = (evInfo?.fromIndex && evInfo?.toIndex)
        ? ` · T${evInfo.fromIndex}⇅T${evInfo.toIndex}`
        : '';
      const elevSpr = this._createBadgeSprite(THREE, `🛗 ${code}${spanTag}`, '#8b5cf6', Math.max(2.6, H + 0.34));
      elevSpr.userData.isFlowBadge = true;
      elevSpr.userData._lodKeepVisible = true;
      elevSpr.userData._lodPartId = part.id;
      elevSpr.userData.baseLocalY = Math.max(2.6, H + 0.34);
      g.add(elevSpr);
      return;
    }
    if (isMultiPurposeOpPart(part)) {
      const code = String(part.flowLabel || 'V1').trim() || 'V1';
      const flowY = Math.max(1.92, H + 0.28);
      const flowSpr = this._createBadgeSprite(THREE, `👷🚜 ${code}`, '#f59e0b', flowY);
      flowSpr.userData.isFlowBadge = true;
      flowSpr.userData.baseLocalY = flowY;
      g.add(flowSpr);
      return;
    }
    const isOp = part.groupId === 7 || String(part.assetId || '').startsWith('OPR_');
    if (isOp) {
      const lInfo = this._lineZonesCache?.resolvePartLine?.(part) || null;
      g.add(this._createOpLabelSprite(THREE, part.stationCode || 'A1', part.cycleTimeSec || 2.4, part.opRole || 'station', {
        useJig: Boolean(part.useJig),
        releaseJig: Boolean(part.releaseJig),
        lineKey: lInfo?.lineKey || ''
      }));
      return;
    }

    // Nếu người dùng đã ghi Tên trên nóc máy: ẨN TOÀN BỘ label nổi (Sprite) và thay bằng bảng phẳng áp sát căn chỉnh trên mặt nóc!
    const roofName = String(part.roofLabel || '').trim();
    if (roofName) {
      const plaque = this._createRoofPlaqueMesh(THREE, part, L, W, H, builtRoot, state);
      if (plaque) g.add(plaque);
      return;
    }

    const stackMeta = this._stackBadgeMeta?.get?.(part.id) || null;
    const tCode = String(part.testCode || '').trim();
    if (tCode) {
      const hT = Number(part.handlingTimeSec || 1.2);
      const tT = Number(part.testTimeSec || 5.5);
      g.add(this._createBadgeSprite(THREE, `TEST ${tCode} · ${hT}+${tT}s`, '#ec4899', Math.max(1.25, H + 0.25)));
    }

    if (part.containerKind === 'jig') {
      const jigLbl = part.shape === 'cart' ? '🔧 XE JIG' : '🔧 KHAY JIG';
      g.add(this._createBadgeSprite(THREE, jigLbl, '#64748b', Math.max(part.shape === 'cart' ? 1.15 : 0.45, H + 0.24)));
    } else if (part.linkedOpId) {
      const linkedOp = this.store?.getPart ? this.store.getPart(part.linkedOpId) : (this.store?.factory?.parts || []).find(x => x.id === part.linkedOpId);
      if (linkedOp) {
        const opTag = linkedOp.opRole === 'input' ? 'IN' : linkedOp.opRole === 'output' ? 'OUT' : linkedOp.opRole === 'packing' ? 'PACK' : (linkedOp.stationCode || 'OP');
        const linkSpr = this._createBadgeSprite(THREE, `🔗 ${opTag}`, '#06b6d4', Math.max(0.40, H + 0.20));
        linkSpr.userData.isOpLinkBadge = true;
        if (stackMeta?.hideLinkBadge) {
          linkSpr.visible = false;
          linkSpr.userData.staticHidden = true;
        }
        g.add(linkSpr);
      }
    }

    if (part.flowLabel) {
      const defaultFlowY = Math.max(0.50, H + 0.44);
      const flowY = stackMeta?.flowBadgeLocalY ?? defaultFlowY;
      const flowSpr = this._createBadgeSprite(THREE, `🏷️ ${part.flowLabel}`, '#facc15', flowY);
      flowSpr.userData.isFlowBadge = true;
      flowSpr.userData.baseLocalY = flowY;
      if (stackMeta?.hideFlowBadge) {
        flowSpr.visible = false;
        flowSpr.userData.staticHidden = true;
      }
      g.add(flowSpr);
    }

    if (part.autoInput) {
      const cyc = Number(part.inputCycleSec || 2.5);
      const tag = part.useJig ? `IN·JIG ${cyc}s` : `IN ${cyc}s/sp`;
      g.add(this._createBadgeSprite(THREE, tag, '#06b6d4', Math.max(0.95, H + (tCode ? 0.52 : 0.28))));
    }
  }

  _createOpLabelSprite(THREE, stationCode, ctSec, opRole = 'station', extra = {}) {
    let codeLabel = '';
    let accent = '#22c55e';
    const opLineKey = extra.lineKey || '';
    const routing = getRoutingForLine(this.store.factory, opLineKey);
    if (opRole === 'output') {
      codeLabel = 'OUT';
      accent = '#f59e0b';
    } else if (opRole === 'packing') {
      codeLabel = 'PACK';
      accent = '#d97706';
    } else if (opRole === 'input') {
      codeLabel = extra.useJig ? 'IN·JIG' : 'IN';
      accent = '#06b6d4';
    } else if (opRole === 'test') {
      codeLabel = String(stationCode || 'T1').trim() || 'T1';
      const rule = resolveOpRoutingRule(routing, codeLabel, opLineKey);
      accent = rule.matched ? rule.color : '#ec4899';
    } else {
      codeLabel = String(stationCode || 'A1').trim() || 'A1';
      const rule = resolveOpRoutingRule(routing, codeLabel, opLineKey);
      accent = rule.matched ? rule.color : resolveStageColor(routing, codeLabel);
    }
    if (extra.releaseJig && opRole !== 'input') {
      codeLabel += '·↓J';
    }
    const ct = Number(ctSec || 2.4);
    const ctLabel = Number.isInteger(ct) ? `${ct}s` : `${ct.toFixed(1).replace(/\.0$/, '')}s`;
    return this._createBadgeSprite(THREE, `${codeLabel} · ${ctLabel}`, accent, 1.94);
  }

  _disposeSubtreeNonShared(rootObj) {
    if (!rootObj) return;
    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedTexs = new Set();
    const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
    const disposeMatList = (rawMat) => {
      const mats = Array.isArray(rawMat) ? rawMat : (rawMat ? [rawMat] : []);
      for (const mat of mats) {
        if (!mat) continue;
        // Bảo toàn vật liệu mờ dùng chung trong _dimmedScopePool khi chỉ hủy 1 phần tử lẻ (tránh use-after-free các phần tử anh em cùng tầng)
        if (mat.userData?._dimmedPooled) continue;
        this._dimmedClones?.delete(mat);
        if (disposedMats.has(mat) || mat === this._contactShadowMat || mat.userData?._sharedCached) continue;
        disposedMats.add(mat);
        for (const tk of texKeys) {
          const tx = mat[tk];
          if (tx && !disposedTexs.has(tx) && !tx.userData?._sharedCached) {
            disposedTexs.add(tx);
            tx.dispose?.();
          }
        }
        mat.dispose?.();
      }
    };
    rootObj.traverse((obj) => {
      if (obj.isInstancedMesh) {
        obj.dispose?.();
      }
      const geo = obj.geometry;
      if (
        geo &&
        !disposedGeos.has(geo) &&
        geo !== this.unitBox &&
        geo !== this.unitCyl &&
        geo !== this.unitPlane &&
        !geo.userData?._sharedCached
      ) {
        disposedGeos.add(geo);
        geo.dispose?.();
      }
      if (this._dimmedOriginals?.has?.(obj)) {
        const origMat = this._dimmedOriginals.get(obj);
        const curMat = obj.material;
        this._dimmedOriginals.delete(obj);
        disposeMatList(curMat);
        obj.material = origMat;
      }
      const dimRec = this._dimmedMatCache?.get?.(obj);
      if (dimRec) {
        this._dimmedMatCache.delete(obj);
        disposeMatList(dimRec.clone);
        obj.material = dimRec.orig;
      }
      disposeMatList(obj.material);
    });
  }

  _tryIncrementalPartSelectionUpdate() {
    if (
      this.mode !== 'three' ||
      !this.store ||
      !this.partGroups?.size ||
      this._rebuildScheduled ||
      !(this._renderedSelPartIds instanceof Set)
    ) {
      return false;
    }
    const nextSlabId = this.store.selectedSlabId || null;
    const nextMarkingId = this.store.selectedMarkingId || null;
    const nextPathId = this.store.selectedPathId || null;
    if (
      nextSlabId !== (this._renderedSelSlabId || null) ||
      nextMarkingId !== (this._renderedSelMarkingId || null) ||
      nextPathId !== (this._renderedSelPathId || null)
    ) {
      return false;
    }

    const prevSet = this._renderedSelPartIds;
    const currSet = this.store.selectedIds || new Set();
    const changedSet = new Set();
    for (const id of prevSet) {
      if (!currSet.has(id)) changedSet.add(id);
    }
    for (const id of currSet) {
      if (!prevSet.has(id)) changedSet.add(id);
    }
    // Tay kéo co giãn đầu băng tải chỉ hiện khi selectedIds.size === 1 -> nếu chuyển giữa 1 và >1 phần tử, cập nhật lại cả phần tử giữ nguyên
    if ((prevSet.size === 1) !== (currSet.size === 1)) {
      if (prevSet.size === 1) {
        for (const id of prevSet) changedSet.add(id);
      }
      if (currSet.size === 1) {
        for (const id of currSet) changedSet.add(id);
      }
    }

    if (changedSet.size === 0) {
      this._updateClearanceAndPortOverlays();
      this._updateVehicleRouteOverlays();
      this.requestRender();
      return true;
    }
    if (changedSet.size > 24) {
      return false;
    }

    const fac = this.store.factory;
    const parts = fac?.parts || [];
    const partById = new Map();
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p) partById.set(p.id, p);
    }

    const targetParts = [];
    for (const pid of changedSet) {
      const part = partById.get(pid);
      const oldEntry = this.partGroups.get(pid);
      if (!part || !oldEntry || !oldEntry.group?.parent || isElevatorPart(part) || isTrashChutePart(part)) {
        return false;
      }
      targetParts.push({ part, oldEntry });
    }

    this.pickables = this.pickables.filter(m => !changedSet.has(m?.userData?.partId));
    this.railDevicePickables = this.railDevicePickables.filter(m => !changedSet.has(m?.userData?.partId));
    this.convEndHandlePickables = this.convEndHandlePickables.filter(m => !changedSet.has(m?.userData?.convEndHandle?.partId));
    this.chuteNodePickables = (this.chuteNodePickables || []).filter(m => !changedSet.has(m?.userData?.chuteNodeHandle?.partId));

    const hasIsolate = Boolean(this.store.isolateTarget);
    const rebuiltItems = [];
    for (let i = 0; i < targetParts.length; i++) {
      const { part, oldEntry } = targetParts[i];
      const hostParent = oldEntry.group.parent;
      const liveX = oldEntry.group.position.x;
      const liveY = oldEntry.group.position.y;
      const liveZ = oldEntry.group.position.z;
      const liveRotY = oldEntry.group.rotation.y;
      const prevVis = oldEntry.group.visible;
      const prevLastLv = oldEntry._lastLevelId;
      const prevLastWs = oldEntry._lastWorkshopId;
      const prevLastVis = oldEntry._lastVisible;

      if (oldEntry._batchedStaticSlots?.length) {
        this._hideBatchedStaticSlots(oldEntry);
      }

      hostParent.remove(oldEntry.group);
      this._disposeSubtreeNonShared(oldEntry.group);
      this.partGroups.delete(part.id);

      const st = hasIsolate ? this.store.getPartDisplayState(part) : 'full';
      const pLvId = part.levelId || 'lv-1';
      const pInteractive = this.store.isPartInteractive
        ? this.store.isPartInteractive(part)
        : (this.store.isLevelInteractive ? this.store.isLevelInteractive(pLvId) : (st === 'full'));
      const isSel = pInteractive && currSet.has(part.id);
      const newGrp = this._createProceduralPart3D(part, st, isSel, hasIsolate ? pInteractive : true);
      newGrp.position.set(liveX, liveY, liveZ);
      newGrp.rotation.y = liveRotY;
      newGrp.visible = prevVis;
      hostParent.add(newGrp);

      const newEntry = this.partGroups.get(part.id);
      if (newEntry) {
        if (prevLastLv !== undefined) newEntry._lastLevelId = prevLastLv;
        if (prevLastWs !== undefined) newEntry._lastWorkshopId = prevLastWs;
        if (prevLastVis !== undefined) newEntry._lastVisible = prevLastVis;
      }
      rebuiltItems.push({ newGrp, hostParent, pLvId, prevVis });
    }

    this._lastShadowCullSig = '';
    this._syncMultiFloorShadowCasters();

    for (let i = 0; i < rebuiltItems.length; i++) {
      const { newGrp, hostParent, pLvId, prevVis } = rebuiltItems[i];
      const wsId = hostParent?.userData?.workshopId || null;
      const lvId = hostParent?.userData?.levelId || pLvId;
      let effOp = 1.0;
      if (wsId && this._spatialWsState?.has(wsId)) {
        effOp = this._spatialWsState.get(wsId).curOp ?? 1.0;
      } else if (this._spatialLvState?.has(lvId)) {
        effOp = this._spatialLvState.get(lvId).curOp ?? 1.0;
      }
      if (effOp <= 0.006) {
        newGrp.visible = false;
      } else {
        if (effOp < 0.992 && hostParent) {
          this._setLevelPickerOpacityFast(hostParent, effOp, { force: true, skipWorkshopSubgroups: !wsId });
        }
        newGrp.visible = prevVis;
      }
    }

    this._renderedSelPartIds = new Set(currSet);
    if (this._spotlightLineKey) this._applyLineSpotlight();
    this._applyFloatingLabelsVisibility();
    this._updateClearanceAndPortOverlays();
    this._updateVehicleRouteOverlays();
    this._onSceneRebuilt?.('selection');
    this.requestRender();
    return true;
  }

  _clearRootGroup() {
    if (!this.rootGroup) return;
    // Giải phóng sạch GPU VRAM (BufferGeometry, Material, Texture) của các đối tượng không dùng chung
    // trong khi vẫn bảo toàn tuyệt đối các Prototype GLB, unitBox/unitCyl/unitPlane & Material cache!
    this._disposeSubtreeNonShared(this.rootGroup);
    while (this.rootGroup.children.length > 0) {
      this.rootGroup.remove(this.rootGroup.children[0]);
    }
    // Hủy cache floorPicker TRƯỚC khi xóa _dimmedClones/_dimmedMatCache để _disposeSubtreeNonShared truy xuất được dimRec.orig (addFillMat) và giải phóng sạch 100% VRAM!
    this._cancelFloorPickerIdleWarmup?.();
    this._disposeFloorPickerCache?.();
    if (this._dimmedClones) {
      for (const cm of this._dimmedClones) cm?.dispose?.();
      this._dimmedClones.clear();
    }
    this._dimmedScopePool?.clear?.();
    this._dimmedOriginals = new WeakMap();
    this._dimmedMatCache = new WeakMap();
    this._floorPickerHoverKey = '';
    this._lastDynRoutesSig = '';
    this._buildGen = (this._buildGen || 0) + 1;
    this._renderedSelPartIds = null;
    this._renderedSelSlabId = null;
    this._renderedSelMarkingId = null;
    this._renderedSelPathId = null;
    this.activeFloorGuideGroup = null;
    if (this._blueprintUnderlayGroups) {
      for (const uGrp of this._blueprintUnderlayGroups.values()) {
        disposeUnderlayObject3D(uGrp);
      }
      this._blueprintUnderlayGroups.clear();
    }
    this.levelLayerGroups?.clear?.();
    this.workshopLayerGroups?.clear?.();
    this._disposeOverlayGroup(this.upperAnchorGroup);
    this._disposeOverlayGroup(this.snapAnchorRingGroup);
    this._bottomViewActive = false;
    this._elevShaftExtensions = [];
    this._chairsByLevel = null;
    this.partGroups.clear();
    this.pickables = [];
    this.slabPickables = [];
    this.markingPickables = [];
    this.aislePickables = [];
    this.wallPickables = [];
    this.structHandlePickables = [];
    this.railDevicePickables = [];
    this.convEndHandlePickables = [];
    this.chuteNodePickables = [];
  }

  _getOrCreateLevelGroup(levelId = 'lv-1') {
    const lvId = levelId || 'lv-1';
    if (!this.levelLayerGroups) this.levelLayerGroups = new Map();
    let grp = this.levelLayerGroups.get(lvId);
    if (!grp) {
      grp = new this.THREE.Group();
      grp.name = `level_layer_${lvId}`;
      grp.userData.levelId = lvId;
      const expMm = this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0;
      grp.position.y = expMm * MM_TO_M;
      this.levelLayerGroups.set(lvId, grp);
      this.rootGroup.add(grp);
    }
    return grp;
  }

  _getOrCreateWorkshopGroup(levelId = 'lv-1', workshopId = null) {
    const lvGrp = this._getOrCreateLevelGroup(levelId);
    if (!workshopId) return lvGrp;
    if (!this.workshopLayerGroups) this.workshopLayerGroups = new Map();
    let wsGrp = this.workshopLayerGroups.get(workshopId);
    if (!wsGrp) {
      wsGrp = new this.THREE.Group();
      wsGrp.name = `workshop_layer_${workshopId}`;
      wsGrp.userData.levelId = levelId || 'lv-1';
      wsGrp.userData.workshopId = workshopId;
      const wOff = this.store.getWorkshopExplodeOffsetMm
        ? this.store.getWorkshopExplodeOffsetMm(workshopId)
        : { dx: 0, dy: 0 };
      wsGrp.position.set(wOff.dx * MM_TO_M, 0, wOff.dy * MM_TO_M);
      this.workshopLayerGroups.set(workshopId, wsGrp);
      lvGrp.add(wsGrp);
    }
    return wsGrp;
  }

  setSceneRebuiltCallback(fn) {
    this._onSceneRebuilt = fn;
  }

  _addRectExcelHandles(kind, id, xMm, yMm, wMm, dMm, ySurf, hostGrp = null) {
    const THREE = this.THREE;
    if (!THREE) return;
    const MM_TO_M = 0.001;
    const x0 = xMm * MM_TO_M, z0 = yMm * MM_TO_M;
    const wM = wMm * MM_TO_M, dM = dMm * MM_TO_M;
    const x1 = x0 + wM, z1 = z0 + dM;
    const xm = (x0 + x1) * 0.5, zm = (z0 + z1) * 0.5;
    const hy = ySurf + 0.045;

    const grp = new THREE.Group();
    const rimMat = new THREE.MeshBasicMaterial({ color: '#0284c7' });
    const fillMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const hitMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.01, depthWrite: false });
    const frameMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });

    // Khung viền xanh Excel mảnh rõ nét quanh Sàn / Vạch đang chọn
    const fw = 0.055;
    for (const [sx, sz, px, pz] of [
      [wM + fw, fw, xm, z0],
      [wM + fw, fw, xm, z1],
      [fw, dM + fw, x0, zm],
      [fw, dM + fw, x1, zm]
    ]) {
      const bar = new THREE.Mesh(this.unitBox, frameMat);
      bar.scale.set(sx, 0.014, sz);
      bar.position.set(px, ySurf + 0.02, pz);
      grp.add(bar);
    }

    const sz = Math.max(0.24, Math.min(0.46, Math.min(wM, dM) * 0.14));
    const hitSz = Math.max(0.52, sz * 1.65);
    const defs = [
      { handle: 'nw', x: x0, z: z0, corner: true },
      { handle: 'n',  x: xm, z: z0, corner: false },
      { handle: 'ne', x: x1, z: z0, corner: true },
      { handle: 'e',  x: x1, z: zm, corner: false },
      { handle: 'se', x: x1, z: z1, corner: true },
      { handle: 's',  x: xm, z: z1, corner: false },
      { handle: 'sw', x: x0, z: z1, corner: true },
      { handle: 'w',  x: x0, z: zm, corner: false }
    ];

    for (const d of defs) {
      const s = d.corner ? sz : sz * 0.86;
      const rim = new THREE.Mesh(this.unitBox, rimMat);
      rim.scale.set(s + 0.07, 0.036, s + 0.07);
      rim.position.set(d.x, hy, d.z);
      grp.add(rim);

      const cap = new THREE.Mesh(this.unitBox, fillMat);
      cap.scale.set(s, 0.046, s);
      cap.position.set(d.x, hy + 0.006, d.z);
      grp.add(cap);

      const hit = new THREE.Mesh(this.unitBox, hitMat);
      hit.scale.set(hitSz, 0.16, hitSz);
      hit.position.set(d.x, hy + 0.02, d.z);
      hit.userData.structHandle = { kind, id, handle: d.handle };
      this.structHandlePickables.push(hit);
      grp.add(hit);
    }
    (hostGrp || this.rootGroup).add(grp);
  }

  _addPathExcelHandles(path, ySurf, hostGrp = null) {
    const THREE = this.THREE;
    if (!THREE || !Array.isArray(path?.points)) return;
    const MM_TO_M = 0.001;
    const grp = new THREE.Group();
    const rimMat = new THREE.MeshBasicMaterial({ color: '#0284c7' });
    const midRimMat = new THREE.MeshBasicMaterial({ color: '#f59e0b' });
    const fillMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const hitMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.01, depthWrite: false });
    const hy = ySurf + 0.06;

    path.points.forEach((pt, idx) => {
      const px = pt.x * MM_TO_M, pz = pt.y * MM_TO_M;
      const rim = new THREE.Mesh(this.unitCyl, rimMat);
      rim.scale.set(0.38, 0.04, 0.38);
      rim.position.set(px, hy, pz);
      grp.add(rim);

      const cap = new THREE.Mesh(this.unitCyl, fillMat);
      cap.scale.set(0.27, 0.05, 0.27);
      cap.position.set(px, hy + 0.006, pz);
      grp.add(cap);

      const hit = new THREE.Mesh(this.unitBox, hitMat);
      hit.scale.set(0.62, 0.20, 0.62);
      hit.position.set(px, hy + 0.02, pz);
      hit.userData.structHandle = { kind: 'path', id: path.id, vertexIndex: idx };
      this.structHandlePickables.push(hit);
      grp.add(hit);
    });

    // Tay nắm giữa đoạn để kéo tách thêm điểm gãy góc mới (giống sửa đường gấp khúc PowerPoint/Excel)
    for (let i = 0; i < path.points.length - 1; i++) {
      const a = path.points[i], b = path.points[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1200) continue;
      const mx = (a.x + b.x) * 0.5 * MM_TO_M;
      const mz = (a.y + b.y) * 0.5 * MM_TO_M;
      const rim = new THREE.Mesh(this.unitBox, midRimMat);
      rim.scale.set(0.25, 0.035, 0.25);
      rim.rotation.y = Math.PI * 0.25;
      rim.position.set(mx, hy, mz);
      grp.add(rim);

      const hit = new THREE.Mesh(this.unitBox, hitMat);
      hit.scale.set(0.52, 0.18, 0.52);
      hit.position.set(mx, hy + 0.02, mz);
      hit.userData.structHandle = { kind: 'path_mid', id: path.id, segIndex: i };
      this.structHandlePickables.push(hit);
      grp.add(hit);
    }

    (hostGrp || this.rootGroup).add(grp);
  }

  _getStripeTexture(stripeKind) {
    if (this._stripeTexCache.has(stripeKind)) return this._stripeTexCache.get(stripeKind);
    const THREE = this.THREE;
    const cvs = document.createElement('canvas');
    cvs.width = 128;
    cvs.height = 128;
    const ctx = cvs.getContext('2d');
    const isRubberMat = stripeKind === 'rubber_mat';
    if (isRubberMat) {
      // Thảm cao su chống trượt chấm bi ESD lặp liền mạch (Tileable 128x128)
      ctx.fillStyle = '#1b2028';
      ctx.fillRect(0, 0, 128, 128);
      for (let y = 16; y < 128; y += 32) {
        for (let x = 16; x < 128; x += 32) {
          ctx.fillStyle = '#0e1218';
          ctx.beginPath();
          ctx.arc(x + 1.5, y + 1.5, 9.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#333d4b';
          ctx.beginPath();
          ctx.arc(x, y, 8.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.arc(x - 1.5, y - 1.5, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      const isRedWhite = stripeKind === 'red_white';
      ctx.fillStyle = isRedWhite ? '#f8fafc' : '#111827';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = isRedWhite ? '#ef4444' : '#facc15';
      // Sọc chéo 45° liền mạch lặp tuần hoàn (Tileable 128x128)
      for (let offset = -128; offset <= 256; offset += 64) {
        ctx.beginPath();
        ctx.moveTo(offset, 0);
        ctx.lineTo(offset + 32, 0);
        ctx.lineTo(offset + 32 - 128, 128);
        ctx.lineTo(offset - 128, 128);
        ctx.closePath();
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.userData = { _sharedCached: true };
    this._stripeTexCache.set(stripeKind, tex);
    return tex;
  }

  _purgeScopeOpacityCache(grp) {
    if (!grp) return;
    const prefix = `${grp.uuid || 'g'}|`;
    if (this._dimmedScopePool?.size) {
      for (const [k, cm] of Array.from(this._dimmedScopePool.entries())) {
        if (!k.startsWith(prefix)) continue;
        this._dimmedScopePool.delete(k);
        this._dimmedClones?.delete(cm);
        cm?.dispose?.();
      }
    }
    if (grp.userData) {
      grp.userData._dimmedScopeMats?.clear?.();
      grp.userData._dimmedApplied = false;
      grp.userData._lastFastOp = undefined;
      grp.userData._lastFastSkipWs = undefined;
    }
  }

  _disposeOverlayGroup(grp) {
    if (!grp) return;
    while (grp.children.length > 0) {
      const ch = grp.children[0];
      grp.remove(ch);
      this._disposeSubtreeNonShared(ch);
    }
    this._purgeScopeOpacityCache(grp);
  }

  _updateClearanceAndPortOverlays() {
    if (!this.clearanceGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.clearanceGroup);
    this._opLinkPickables = [];

    const THREE = this.THREE;
    const fac = this.store.factory;
    const allParts = fac.parts || [];

    // 1. Vẽ mũi tên hướng mặt OP (+Z) khi chọn OP & dây liên kết (Link) giữa OP <-> Khay/Thùng liệu
    const selIds = this.store.selectedIds || new Set();
    const activeOpIds = new Set();
    const linkedByOpId = new Map();
    for (const p of allParts) {
      const isOp = p.groupId === 7 || p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || p.traits?.operator;
      if (isOp && selIds.has(p.id)) activeOpIds.add(p.id);
      if (p.linkedOpId) {
        let arr = linkedByOpId.get(p.linkedOpId);
        if (!arr) {
          arr = [];
          linkedByOpId.set(p.linkedOpId, arr);
        }
        arr.push(p);
        if (selIds.has(p.id) || this.store.showPorts) activeOpIds.add(p.linkedOpId);
      }
      if (isOp && this.store.showPorts) activeOpIds.add(p.id);
    }

    if (activeOpIds.size > 0) {
      const linkLinePts = [];
      const linkDotMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4 });
      const faceMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.78, depthWrite: false });

      for (const opId of activeOpIds) {
        const opPart = this.store?.getPart ? this.store.getPart(opId) : allParts.find(x => x.id === opId);
        if (!opPart || this.store.getPartDisplayState(opPart) === 'hidden') continue;
        const lvOp = this.store.getLevelElevationMm(opPart.levelId || 'lv-1');
        const ox = opPart.x * MM_TO_M;
        const oz = opPart.y * MM_TO_M;
        const oy = (lvOp + (opPart.z || 0)) * MM_TO_M;

        // Chỉ báo hướng mặt OP (+Z front: -sin(theta), +cos(theta))
        if (selIds.has(opId)) {
          const th = degToRad(opPart.rotDeg || 0);
          const fx = -Math.sin(th);
          const fz = Math.cos(th);
          const shaft = new THREE.Mesh(this.unitBox, faceMat);
          shaft.scale.set(0.08, 0.014, 0.46);
          shaft.position.set(ox + fx * 0.42, oy + 0.025, oz + fz * 0.42);
          shaft.rotation.y = -th;
          this.clearanceGroup.add(shaft);

          const tip = new THREE.Mesh(this.unitCyl, faceMat);
          tip.scale.set(0.18, 0.018, 0.18);
          tip.position.set(ox + fx * 0.68, oy + 0.026, oz + fz * 0.68);
          this.clearanceGroup.add(tip);
        }

        // Dây liên kết 3D tới toàn bộ Khay / Thùng liệu / Máy bán tự động của OP này (hỗ trợ nhấn đúp 2 lần trực tiếp trên dây để xóa liên kết!)
        const linkHitMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.001, depthWrite: false });
        const linkedItems = linkedByOpId.get(opId) || [];
        for (const cnt of linkedItems) {
          if (this.store.getPartDisplayState(cnt) === 'hidden') continue;
          const lvCnt = this.store.getLevelElevationMm(cnt.levelId || 'lv-1');
          const cx = cnt.x * MM_TO_M;
          const cz = cnt.y * MM_TO_M;
          const cy = (lvCnt + (cnt.z || 0) + (cnt.h || 200) * 0.65) * MM_TO_M;
          const pA = new THREE.Vector3(ox, oy + 0.88, oz);
          const pB = new THREE.Vector3(cx, cy, cz);
          const isHovLink = this._hoveredRouteKey === `op_link:${cnt.id}`;
          if (isHovLink) {
            const hGeo = new THREE.BufferGeometry().setFromPoints([pA, pB]);
            const hMat = new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 1.0 });
            this.clearanceGroup.add(new THREE.LineSegments(hGeo, hMat));
          } else {
            linkLinePts.push(pA, pB);
          }
          const ring = new THREE.Mesh(this.unitCyl, isHovLink ? new THREE.MeshBasicMaterial({ color: 0xf43f5e }) : linkDotMat);
          ring.scale.set(isHovLink ? 0.16 : 0.11, 0.03, isHovLink ? 0.16 : 0.11);
          ring.position.set(cx, cy + 0.02, cz);
          this.clearanceGroup.add(ring);

          // Ống bắt chuột 3D dọc theo dây liên kết để dễ dàng nhấn đúp xóa liên kết
          const segVec = new THREE.Vector3().subVectors(pB, pA);
          const segLen = segVec.length();
          const linkInteractive = this.store.isPartInteractive
            ? (this.store.isPartInteractive(cnt) && this.store.isPartInteractive(opPart))
            : (this.store.isLevelInteractive?.(cnt.levelId || 'lv-1') !== false);
          if (segLen > 0.08 && linkInteractive) {
            const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
            const hitCyl = new THREE.Mesh(this.unitCyl, linkHitMat);
            hitCyl.scale.set(0.32, segLen, 0.32);
            hitCyl.position.copy(mid);
            hitCyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), segVec.clone().normalize());
            hitCyl.userData.routeHit = { kind: 'op_link', partId: cnt.id, opId, levelId: cnt.levelId || opPart.levelId || 'lv-1' };
            this._opLinkPickables.push(hitCyl);
            this.clearanceGroup.add(hitCyl);
          }
        }
      }

      if (linkLinePts.length) {
        const lGeo = new THREE.BufferGeometry().setFromPoints(linkLinePts);
        const lMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85 });
        this.clearanceGroup.add(new THREE.LineSegments(lGeo, lMat));
      }
    }
    this.routePickables = [...(this._vehRoutePickables || []), ...(this._opLinkPickables || [])];

    // Đã gỡ bỏ hoàn toàn lớp phủ Vùng an toàn / Công thái học (chỉ giữ Cổng nối 3D khi người dùng chủ động bật)
    this.store.lastClashes = [];
    const showPorts = Boolean(this.store.showPorts);
    if (!showPorts) return;

    const inMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const outMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    for (const p of fac.parts || []) {
      if (this.store.getPartDisplayState(p) === 'hidden') continue;
      const ports = getPartWorldPorts(p);
      if (!ports.length) continue;
      const lvElevMm = this.store.getLevelElevationMm(p.levelId || 'lv-1');
      for (const pt of ports) {
        const dot = new THREE.Mesh(this.unitCyl, pt.kind === 'in' ? inMat : outMat);
        dot.scale.set(0.09, 0.05, 0.09);
        dot.position.set(pt.x * MM_TO_M, (lvElevMm + pt.z) * MM_TO_M + 0.03, pt.y * MM_TO_M);
        this.clearanceGroup.add(dot);
      }
    }
  }

  _getRouteSharedMat(hexColor, opacity = 1.0, transparent = false, depthWrite = true) {
    if (!this._sharedRouteMats) this._sharedRouteMats = new Map();
    const key = `${hexColor}_${opacity}_${transparent ? 1 : 0}_${depthWrite ? 1 : 0}`;
    let mat = this._sharedRouteMats.get(key);
    if (!mat) {
      mat = new this.THREE.MeshBasicMaterial({
        color: hexColor,
        transparent,
        opacity,
        depthWrite
      });
      mat.userData = { _sharedCached: true };
      this._sharedRouteMats.set(key, mat);
    }
    return mat;
  }

  _drawPolylineRoute(targetGrp, pts, elevMm, hexColor = 0xfacc15, closed = false, hitMeta = null) {
    const THREE = this.THREE;
    if (!pts || pts.length < 1) return;
    const yM = elevMm * MM_TO_M + 0.022;
    const isHov = Boolean(hitMeta?.hoverActive);
    const activeHex = isHov ? 0xf43f5e : hexColor;
    const stripMat = this._getRouteSharedMat(activeHex, isHov ? 0.86 : 0.52, true, false);
    const startMat = this._getRouteSharedMat(isHov ? 0xf43f5e : 0x22c55e, 1, false, true);
    const midMat = this._getRouteSharedMat(activeHex, 1, false, true);
    const endMat = this._getRouteSharedMat(isHov ? 0xf43f5e : 0x38bdf8, 1, false, true);
    const hitMat = hitMeta
      ? this._getRouteSharedMat(0x38bdf8, 0.001, true, false)
      : null;

    const count = closed && pts.length >= 2 ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const lenM = Math.hypot(b.x - a.x, b.y - a.y) * MM_TO_M;
      if (lenM < 0.05) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const cx = (a.x + b.x) * 0.5 * MM_TO_M;
      const cz = (a.y + b.y) * 0.5 * MM_TO_M;
      const seg = new THREE.Mesh(this.unitBox, stripMat);
      seg.scale.set(lenM, isHov ? 0.020 : 0.013, isHov ? 0.30 : 0.23);
      seg.position.set(cx, yM, cz);
      seg.rotation.y = -ang;
      targetGrp.add(seg);

      if (hitMeta && hitMat && hitMeta.pickList) {
        const hitSeg = new THREE.Mesh(this.unitBox, hitMat);
        hitSeg.scale.set(lenM + 0.24, 0.16, 0.62);
        hitSeg.position.set(cx, yM + 0.03, cz);
        hitSeg.rotation.y = -ang;
        hitSeg.userData.routeHit = { kind: hitMeta.kind || 'veh_route', partId: hitMeta.partId, segIndex: i };
        hitMeta.pickList.push(hitSeg);
        targetGrp.add(hitSeg);
      }
    }

    for (let i = 0; i < pts.length; i++) {
      const mat = i === 0 ? startMat : (i === pts.length - 1 ? endMat : midMat);
      const disc = new THREE.Mesh(this.unitCyl, mat);
      disc.scale.set(isHov ? 0.32 : 0.24, 0.020, isHov ? 0.32 : 0.24);
      disc.position.set(pts[i].x * MM_TO_M, yM + 0.005, pts[i].y * MM_TO_M);
      targetGrp.add(disc);

      if (hitMeta && hitMat && hitMeta.pickList) {
        const hitNode = new THREE.Mesh(this.unitCyl, hitMat);
        hitNode.scale.set(0.66, 0.18, 0.66);
        hitNode.position.set(pts[i].x * MM_TO_M, yM + 0.03, pts[i].y * MM_TO_M);
        hitNode.userData.routeHit = { kind: hitMeta.kind || 'veh_route', partId: hitMeta.partId, pointIndex: i };
        hitMeta.pickList.push(hitNode);
        targetGrp.add(hitNode);
      }
    }
  }

  _updateVehicleRouteOverlays() {
    if (!this.routeGroup || !this.THREE) return;
    while (this.routeGroup.children.length > 0) {
      this.routeGroup.remove(this.routeGroup.children[0]);
    }
    this._vehRoutePickables = [];
    const allParts = this.store.factory.parts || [];
    for (const p of allParts) {
      if (this.store.getPartDisplayState(p) === 'hidden') continue;
      if (!p.waypoints || p.waypoints.length < 2) continue;
      if (p.vehMode === 'auto_flow') continue; // Chế độ Auto Flow sẽ hiển thị đường tìm tự động A* trực tiếp!
      const pLvId = p.levelId || 'lv-1';
      const lvElev = this.store.getLevelElevationMm(pLvId);
      const isSel = this.store.selectedIds.has(p.id);
      const canInteract = this.store.isPartInteractive
        ? this.store.isPartInteractive(p)
        : (this.store.isLevelInteractive ? this.store.isLevelInteractive(pLvId) : true);
      const isHov = this._hoveredRouteKey === `veh_route:${p.id}`;
      this._drawPolylineRoute(
        this.routeGroup,
        p.waypoints,
        lvElev,
        isSel ? 0x38bdf8 : 0xfacc15,
        Boolean(p.routeLoop),
        canInteract ? { kind: 'veh_route', partId: p.id, levelId: pLvId, pickList: this._vehRoutePickables, hoverActive: isHov } : null
      );
    }

    // Hiển thị dây lộ trình 3D giữa Đoàn người (G1..) -> Ghim định vị (M1 -> M2..) khi chọn Đoàn/Ghim (nhấn đúp để xóa!)
    const cr = this.store.factory?.crowdRouting || this.store.factory?.routing?.crowdRouting;
    if (cr && Array.isArray(cr.edges) && cr.edges.length && Array.isArray(cr.nodes)) {
      const selIds = this.store.selectedIds || new Set();
      const anyCrowdOrPinSel = allParts.some(p => selIds.has(p.id) && (isCrowdGroupPart(p) || isWaypointPinPart(p)));
      if (anyCrowdOrPinSel || (this._hoveredRouteKey && this._hoveredRouteKey.startsWith('crowd_edge:'))) {
        const nodeMap = new Map(cr.nodes.map(n => [n.id, n]));
        const resolveCrowdNodePart = (node) => {
          if (!node) return null;
          if (node.partId) {
            const byId = this.store?.getPart ? this.store.getPart(node.partId) : allParts.find(p => p.id === node.partId);
            if (byId) return byId;
          }
          if (node.type === 'crowd_actor') {
            const code = String(node.crowdCode || '').trim().toUpperCase();
            return allParts.find(p =>
              isCrowdGroupPart(p) &&
              (!node.levelId || (p.levelId || 'lv-1') === node.levelId) &&
              String(p.crowdCode || p.flowLabel || 'G1').trim().toUpperCase() === code
            ) || null;
          }
          if (node.type === 'crowd_pin') {
            const code = String(node.pinCode || '').trim().toUpperCase();
            return allParts.find(p =>
              isWaypointPinPart(p) &&
              (!node.levelId || (p.levelId || 'lv-1') === node.levelId) &&
              String(p.pinCode || p.flowLabel || 'M1').trim().toUpperCase() === code
            ) || null;
          }
          return null;
        };
        for (const ce of cr.edges) {
          const nFrom = nodeMap.get(ce.from);
          const nTo = nodeMap.get(ce.to);
          const pFrom = resolveCrowdNodePart(nFrom);
          const pTo = resolveCrowdNodePart(nTo);
          if (!pFrom || !pTo) continue;
          if (this.store.getPartDisplayState(pFrom) === 'hidden' || this.store.getPartDisplayState(pTo) === 'hidden') continue;
          const pLvId = pFrom.levelId || 'lv-1';
          if ((pTo.levelId || 'lv-1') !== pLvId) continue;
          const isHov = this._hoveredRouteKey === `crowd_edge:${ce.id}`;
          if (!isHov && !selIds.has(pFrom.id) && !selIds.has(pTo.id)) continue;
          const lvElev = this.store.getLevelElevationMm(pLvId);
          const canInteract = this.store.isPartInteractive
            ? (this.store.isPartInteractive(pFrom) && this.store.isPartInteractive(pTo))
            : (this.store.isLevelInteractive ? this.store.isLevelInteractive(pLvId) : true);
          this._drawPolylineRoute(
            this.routeGroup,
            [{ x: pFrom.x, y: pFrom.y }, { x: pTo.x, y: pTo.y }],
            lvElev,
            0x0ea5e9,
            false,
            canInteract ? { kind: 'crowd_edge', partId: ce.id, edgeId: ce.id, levelId: pLvId, pickList: this._vehRoutePickables, hoverActive: isHov } : null
          );
        }
      }
    }

    this.routePickables = [...this._vehRoutePickables, ...(this._opLinkPickables || [])];
  }

  pickRouteAt(clientX, clientY) {
    if (this.store?.floorPickerOpen || !this.raycaster || !this.camera || !this.canvas) return null;
    if (!this.routePickables?.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1
    };
    this.raycaster.setFromCamera(ndc, this.camera);
    this.routeGroup?.updateMatrixWorld?.(true);
    this.clearanceGroup?.updateMatrixWorld?.(true);
    const hits = this.raycaster.intersectObjects(this.routePickables, false);
    if (!hits.length) return null;
    const slabOcc = this.getOpaqueSlabOccluder(this.raycaster);
    const best = hits.find(h => {
      if (!this._isObjectChainVisible(h.object)) return false;
      const rh = h.object?.userData?.routeHit;
      if (!rh) return false;
      const rLv = rh.levelId || this.store?.getPart?.(rh.partId)?.levelId || 'lv-1';
      if (slabOcc && slabOcc.levelId !== rLv && slabOcc.distance + 0.025 < h.distance) return false;
      return true;
    });
    if (!best) return null;
    const rHit = best.object?.userData?.routeHit || null;
    if (!rHit) return null;
    if (this.pickables?.length) {
      const partHits = this.raycaster.intersectObjects(this.pickables, false);
      const blockingHit = partHits.find(h => {
        if (!this._isObjectChainVisible(h.object)) return false;
        const p = this.store?.getPart?.(h.object?.userData?.partId);
        if (!p) return false;
        const pLv = this.resolveHitVisualLevelId(h.object, p);
        const isUpperPortalHit = pLv !== (p.levelId || 'lv-1');
        const hitInteractive = isUpperPortalHit
          ? (this.store.isLevelInteractive ? this.store.isLevelInteractive(pLv) : true)
          : (this.store.isPartInteractive ? this.store.isPartInteractive(p) : true);
        if (!hitInteractive) return false;
        if (slabOcc && slabOcc.levelId !== pLv && slabOcc.distance + 0.025 < h.distance) return false;
        return true;
      });
      if (blockingHit && blockingHit.distance + 0.18 < best.distance) {
        return null;
      }
    }
    return rHit;
  }

  setHoveredRoute(routeHit = null) {
    const nextKey = routeHit ? `${routeHit.kind}:${routeHit.partId}` : null;
    if (nextKey === this._hoveredRouteKey) return;
    this._hoveredRouteKey = nextKey;
    this._updateVehicleRouteOverlays();
    this._updateClearanceAndPortOverlays();
    this.requestRender();
  }

  /**
   * Vẽ quỹ đạo A* thực tế của đội xe AGV / Xe nâng đang chạy nhiệm vụ Flow có điều kiện
   */
  setDynamicVehicleRoutes(routes = []) {
    if (!this.dynamicRouteGroup || !this.THREE) return;
    let sig = '';
    if (Array.isArray(routes) && routes.length) {
      const parts = [];
      for (let i = 0; i < routes.length; i++) {
        const rt = routes[i];
        const pts = rt?.ptsMm;
        if (!pts || pts.length < 2) continue;
        let rStr = `${rt.carrying ? 1 : 0}:${Math.round(rt.elevMm || 0)}:`;
        for (let k = 0; k < pts.length; k++) {
          rStr += `${Math.round(pts[k].x)},${Math.round(pts[k].y)};`;
        }
        parts.push(rStr);
      }
      sig = parts.join('|');
    }
    if (sig === this._lastDynRoutesSig) return;
    this._lastDynRoutesSig = sig;
    this._disposeOverlayGroup(this.dynamicRouteGroup);
    for (const rt of routes) {
      if (!rt.ptsMm || rt.ptsMm.length < 2) continue;
      this._drawPolylineRoute(this.dynamicRouteGroup, rt.ptsMm, rt.elevMm || 0, rt.carrying ? 0x22c55e : 0x38bdf8, false);
    }
    this.requestRender();
  }

  setRouteDraftOverlay(points = [], elevMm = 0) {
    if (!this.routeDraftGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.routeDraftGroup);
    if (points.length) {
      this._drawPolylineRoute(this.routeDraftGroup, points, elevMm, 0x38bdf8, false);
    }
    this.requestRender();
  }

  /**
   * Hiển thị đường ống trượt rác 3D xem trước trực tiếp (màu Xanh/Vàng/Đỏ theo độ dốc trọng lực thực tế).
   * Dùng toàn bộ unitBox/unitCyl/unitSphere & material _sharedCached nên 0 cấp phát GPU khi rê chuột 60 FPS!
   */
  setChuteDraftOverlay(worldPointsMm = [], opts = {}) {
    if (!this.routeDraftGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.routeDraftGroup);
    if (!Array.isArray(worldPointsMm) || !worldPointsMm.length) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const pool = _getArchPool(THREE);
    const lib = _buildArchMaterials(THREE, pool, null, false);
    const baseElevMm = Number(opts.baseElevMm) || 0;
    const diamM = Math.max(0.35, Math.min(1.20, (Number(opts.diameterMm) || 600) * MM_TO_M));
    const isBox = opts.style === 'outdoor_box';
    const scratch = this._chuteScratch ||= {
      pts: [], dir: new THREE.Vector3(), ref: new THREE.Vector3(),
      right: new THREE.Vector3(), up: new THREE.Vector3(), basis: new THREE.Matrix4()
    };
    const ptsM = scratch.pts;
    ptsM.length = worldPointsMm.length;
    for (let i = 0; i < ptsM.length; i++) {
      const pt = worldPointsMm[i];
      (ptsM[i] ||= new THREE.Vector3()).set(
        (Number(pt.x) || 0) * MM_TO_M,
        Math.max(0.15, ((Number(pt.z) || 0) + baseElevMm) * MM_TO_M),
        (Number(pt.y) || 0) * MM_TO_M
      );
    }
    const analysis = ptsM.length >= 2 ? analyzeChutePath(worldPointsMm, opts) : null;

    // 1. Nút điểm & tia gióng thẳng đứng xuống nền tầng xả
    for (let i = 0; i < ptsM.length; i++) {
      const pt = ptsM[i];
      const sp = new THREE.Mesh(pool.unitSphere, lib.nodeCyan);
      const sd = i === 0 || i === ptsM.length - 1 ? 0.36 : 0.28;
      sp.scale.set(sd, sd, sd);
      sp.position.copy(pt);
      this.routeDraftGroup.add(sp);

      const dropH = Math.max(0.05, pt.y - baseElevMm * MM_TO_M);
      const leg = new THREE.Mesh(pool.unitCyl, lib.nodeCyan);
      leg.scale.set(0.04, dropH, 0.04);
      leg.position.set(pt.x, baseElevMm * MM_TO_M + dropH * 0.5, pt.z);
      this.routeDraftGroup.add(leg);
    }

    // 2. Đoạn ống xem trước tô màu theo độ dốc từng đoạn
    if (ptsM.length >= 2) {
      for (let i = 0; i < ptsM.length - 1; i++) {
        const p0 = ptsM[i];
        const p1 = ptsM[i + 1];
        const dir = scratch.dir.subVectors(p1, p0);
        const segLen = dir.length();
        if (segLen < 0.05) continue;
        const segInfo = analysis?.segments?.[i];
        const mat = segInfo?.status === 'bad'
          ? lib.draftBad
          : (segInfo?.status === 'warn' ? lib.draftWarn : lib.draftOk);
        const fwd = dir.normalize();
        const refUp = Math.abs(fwd.y) > 0.985 ? scratch.ref.set(0, 0, 1) : scratch.ref.set(0, 1, 0);
        const right = scratch.right.crossVectors(refUp, fwd).normalize();
        const upPerp = scratch.up.crossVectors(fwd, right).normalize();
        const basis = scratch.basis.makeBasis(right, upPerp, fwd);

        const segGrp = new THREE.Group();
        segGrp.position.copy(p0).add(p1).multiplyScalar(0.5);
        segGrp.quaternion.setFromRotationMatrix(basis);
        if (isBox) {
          const m = new THREE.Mesh(pool.unitBox, mat);
          m.scale.set(diamM, diamM, segLen);
          segGrp.add(m);
        } else {
          const m = new THREE.Mesh(pool.unitCyl, mat);
          m.scale.set(diamM, segLen, diamM);
          m.rotation.x = Math.PI * 0.5;
          segGrp.add(m);
        }
        this.routeDraftGroup.add(segGrp);
      }
    }
    this.requestRender();
  }

  /**
   * Đồng bộ lớp phủ Nền Bản Vẽ 2D (PNG / DXF / DWG Underlay) độc lập theo từng tầng.
   * Không thêm vào pickables, không tham gia mô phỏng, tự giải phóng GPU texture/geometry cũ.
   */
  setBlueprintUnderlays(entriesMap, opts = {}) {
    this._blueprintUnderlayData = entriesMap instanceof Map ? entriesMap : new Map();
    this._blueprintUnderlayOpts = {
      isPresent: Boolean(opts.isPresent),
      isDarkTheme: opts.isDarkTheme !== undefined ? Boolean(opts.isDarkTheme) : (this._visualTheme === 'dark')
    };
    this._rebuildBlueprintUnderlays({ syncSpatial: true });
    this.requestRender();
  }

  _rebuildBlueprintUnderlays({ syncSpatial = false, retained = null } = {}) {
    if (!this._blueprintUnderlayGroups) this._blueprintUnderlayGroups = new Map();
    for (const oldGrp of this._blueprintUnderlayGroups.values()) {
      disposeUnderlayObject3D(oldGrp);
    }
    this._blueprintUnderlayGroups.clear();

    if (!this.THREE || this.mode !== 'three' || !this.rootGroup || !this._blueprintUnderlayData?.size) {
      if (retained) for (const group of retained.values()) disposeUnderlayObject3D(group);
      return;
    }

    const isPresent = Boolean(this._blueprintUnderlayOpts?.isPresent || this._presentationActive);
    const isDarkTheme = this._blueprintUnderlayOpts?.isDarkTheme !== undefined
      ? Boolean(this._blueprintUnderlayOpts.isDarkTheme)
      : (this._visualTheme === 'dark');
    const maxAnisotropy = this.renderer?.capabilities?.getMaxAnisotropy
      ? Math.min(4, this.renderer.capabilities.getMaxAnisotropy())
      : 4;

    for (const [lvId, entry] of this._blueprintUnderlayData.entries()) {
      if (!entry || entry.visible === false) continue;
      if (isPresent && entry.hideInPresent !== false) continue;

      // Explicit layer edits use setBlueprintUnderlays (no retained groups).
      const cached = retained?.get(lvId);
      if (cached) retained.delete(lvId);
      if (this._perf) this._perf[cached ? 'reused' : 'created']++;
      const uGrp = cached || buildUnderlayObject3D(
        this.THREE,
        { ...entry, levelId: lvId },
        {
          isDarkTheme,
          maxAnisotropy,
          onTextureReady: () => this.requestRender()
        }
      );
      if (entry.kind === 'dxf') {
        const dxfHex = isDarkTheme ? 0x7dd3fc : 0x0f172a;
        uGrp.traverse?.((obj) => {
          if (obj.isLineSegments && obj.material?.color) obj.material.color.setHex(dxfHex);
        });
      }
      const lvElevMm = this.store?.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(lvId)
        : (this.store?.getLevelElevationMm ? this.store.getLevelElevationMm(lvId) : 0);
      uGrp.position.y = (Number(lvElevMm) || 0) * MM_TO_M + 0.015;

      const lvGrp = this._getOrCreateLevelGroup(lvId);
      uGrp.visible = true;
      lvGrp.add(uGrp);
      this._blueprintUnderlayGroups.set(lvId, uGrp);

      if (syncSpatial) {
        const st = this._spatialLvState?.get(lvId);
        const curOp = st
          ? st.curOp
          : ((this.store?.getLevelDisplayMode?.(lvId) === 'hidden') ? 0 : 1);
        if (curOp < 0.992) {
          this._setLevelPickerOpacityFast(lvGrp, curOp, { skipWorkshopSubgroups: true, force: true });
        }
      }
    }
    if (retained) for (const group of retained.values()) disposeUnderlayObject3D(group);
  }

  updateBlueprintUnderlayTransform(levelId, xMm, yMm, rotDeg = 0) {
    const uGrp = this._blueprintUnderlayGroups?.get(levelId);
    if (!uGrp) return false;
    uGrp.position.x = (Number(xMm) || 0) * MM_TO_M;
    uGrp.position.z = (Number(yMm) || 0) * MM_TO_M;
    uGrp.rotation.y = -degToRad(Number(rotDeg) || 0);
    this.requestRender();
    return true;
  }

  updateBlueprintUnderlayOpacity(levelId, opacity) {
    const uGrp = this._blueprintUnderlayGroups?.get(levelId);
    if (!uGrp) return false;
    const op = Math.max(0.05, Math.min(1, Number(opacity) || 0.82));
    const st = this._spatialLvState?.get(levelId);
    const lvFactor = st ? Math.max(0, Math.min(1, Number(st.curOp ?? 1))) : 1;
    uGrp.traverse?.((obj) => {
      const rec = this._dimmedMatCache?.get(obj);
      if (rec?.orig && !Array.isArray(rec.orig)) {
        rec.orig.opacity = op;
        if (rec.orig.userData) rec.orig.userData.baseOpacity = op;
      }
      if (obj.material && !Array.isArray(obj.material)) {
        if (obj.material.userData) obj.material.userData.baseOpacity = op;
        obj.material.opacity = rec && obj.material === rec.clone ? (op * lvFactor) : op;
      }
    });
    this.requestRender();
    return true;
  }

  /**
   * Di chuyển khung nhìn theo độ lệch pixel màn hình (dùng cho kéo nhấn con lăn chuột giữa kể cả khi đang vẽ tường/lối đi).
   */
  panByScreenDelta(deltaX, deltaY) {
    const dx = Number(deltaX) || 0;
    const dy = Number(deltaY) || 0;
    if (!dx && !dy) return;
    if (this.mode !== 'three' || !this.camera || !this.controls || !this.THREE) {
      const panScale = (this.fbDist || 22000) * 0.0014;
      const yaw = this.fbYaw || 0;
      this.camTargetMm.x -= (dx * Math.cos(yaw) + dy * Math.sin(yaw)) * panScale;
      this.camTargetMm.y -= (-dx * Math.sin(yaw) + dy * Math.cos(yaw)) * panScale;
      this.requestRender();
      return;
    }

    const THREE = this.THREE;
    if (!this._panTmpRight) this._panTmpRight = new THREE.Vector3();
    if (!this._panTmpUp) this._panTmpUp = new THREE.Vector3();
    if (!this._panTmpOffset) this._panTmpOffset = new THREE.Vector3();
    if (!this._panTmpEye) this._panTmpEye = new THREE.Vector3();

    const cam = this.camera;
    const elW = Math.max(1, this.canvas?.clientWidth || 1200);
    const elH = Math.max(1, this.canvas?.clientHeight || 800);
    const panSpeed = Number(this.controls.panSpeed) || 0.92;

    let distX = 0;
    let distY = 0;
    if (cam.isPerspectiveCamera) {
      this._panTmpEye.copy(cam.position).sub(this.controls.target);
      const targetDist = this._panTmpEye.length() * Math.tan(((cam.fov || 45) * 0.5) * Math.PI / 180);
      distX = (2 * dx * targetDist * panSpeed) / elH;
      distY = (2 * dy * targetDist * panSpeed) / elH;
    } else if (cam.isOrthographicCamera) {
      const z = Math.max(1e-4, cam.zoom || 1);
      distX = (dx * (cam.right - cam.left) * panSpeed) / z / elW;
      distY = (dy * (cam.top - cam.bottom) * panSpeed) / z / elH;
    } else {
      return;
    }

    cam.updateMatrix();
    this._panTmpRight.setFromMatrixColumn(cam.matrix, 0);
    if (this.controls.screenSpacePanning !== false) {
      this._panTmpUp.setFromMatrixColumn(cam.matrix, 1);
    } else {
      this._panTmpUp.crossVectors(cam.up, this._panTmpRight);
    }

    this._panTmpOffset.copy(this._panTmpRight).multiplyScalar(-distX).addScaledVector(this._panTmpUp, distY);
    cam.position.add(this._panTmpOffset);
    this.controls.target.add(this._panTmpOffset);
    cam.updateMatrixWorld();

    this.camTargetMm.x = this.controls.target.x / MM_TO_M;
    this.camTargetMm.y = this.controls.target.z / MM_TO_M;
    this.camTargetMm.z = this.controls.target.y / MM_TO_M;
    this._notifyCameraChange?.();
    this.requestRender();
  }

  /**
   * Bật/tắt lưới trục mặt bằng trên không gian 3D (mặc định tắt để tránh rối mắt trên mặt sàn).
   */
  setFloorGridVisible(visible = false) {
    this.showFloorGrid = Boolean(visible);
    if (this.mode === 'three') {
      this._syncActiveFloorGuides();
      this.requestRender();
    }
  }

  /**
   * Chuyển đổi tức thì vật liệu vỏ ống xả rác giữa đặc (solid) và kính xuyên vỏ (X-Ray) mà không cần dựng lại cảnh 3D.
   * Tự động bật X-Ray cho ống nào đang có kiện rác trượt bên trong hoặc đang bật thủ công `part.chuteXray = true`.
   */
  _syncChuteShellXrayMaterials() {
    if (!this.THREE || !this.partGroups?.size) return;
    const pool = _getArchPool(this.THREE);
    const lib = _buildArchMaterials(this.THREE, pool, null, false);
    const xrayMat = lib.chuteXrayShell;
    for (const [partId, entry] of this.partGroups.entries()) {
      const part = entry?.part;
      const grp = entry?.group;
      if (!part || !grp || !isTrashChutePart(part)) continue;
      const wantXray = Boolean(part.chuteXray || this._activeChuteDropIds?.has(partId));
      if (entry._chuteXrayApplied === wantXray) continue;
      grp.traverse((obj) => {
        if (!obj?.isMesh || !obj.userData?.isChuteShell) return;
        if (!obj.userData.solidMat) obj.userData.solidMat = obj.material;
        if (obj.userData.solidCastShadow === undefined) obj.userData.solidCastShadow = obj.castShadow;
        if (wantXray) {
          obj.material = xrayMat;
          obj.castShadow = false;
          obj.renderOrder = 1;
        } else {
          obj.material = obj.userData.solidMat;
          obj.castShadow = Boolean(obj.userData.solidCastShadow);
          obj.renderOrder = 0;
        }
      });
      entry._chuteXrayApplied = wantXray;
    }
  }

  /**
   * Đồng bộ vị trí 3D các túi rác / kiện phế liệu đang trượt trong ống trượt rác (tái sử dụng pool _sharedCached, 0 cấp phát GPU/khung).
   */
  syncChuteTrashDrops(drops = []) {
    if (!this.THREE || !this.chuteSimGroup) return;
    const list = Array.isArray(drops) ? drops : [];
    const pool = _getArchPool(this.THREE);
    const THREE = this.THREE;
    if (!this._chuteDropMats) {
      const mk = (key, spec) => _getArchMat(THREE, pool, key, spec);
      this._chuteDropMats = {
        bagDark: mk('chute_drop_bag_dark_v2', { color: 0x0284c7, roughness: 0.42, metalness: 0.06 }),
        bagGreen: mk('chute_drop_bag_green_v2', { color: 0x16a34a, roughness: 0.42, metalness: 0.06 }),
        carton: mk('chute_drop_carton_v2', { color: 0xd99b52, roughness: 0.72, metalness: 0.04 }),
        jamWarn: mk('chute_drop_jam_warn_v2', { color: 0xf59e0b, emissive: 0xb45309, emissiveIntensity: 0.45, roughness: 0.42, metalness: 0.08 }),
        jamRed: mk('chute_drop_jam_red_v2', { color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.55, roughness: 0.36, metalness: 0.08 })
      };
    }

    const nextActiveIds = new Set();
    for (let i = 0; i < list.length; i++) {
      if (list[i]?.partId) nextActiveIds.add(list[i].partId);
    }
    this._activeChuteDropIds = nextActiveIds;
    this._syncChuteShellXrayMaterials();

    const maxVis = Math.min(24, list.length);
    while (this._chuteDropPool.length < maxVis) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(pool.unitBox, this._chuteDropMats.carton);
      body.castShadow = false;
      body.receiveShadow = false;
      body.raycast = () => {};
      const bag = new THREE.Mesh(pool.unitSphere, this._chuteDropMats.bagDark);
      bag.castShadow = false;
      bag.receiveShadow = false;
      bag.raycast = () => {};
      const neck = new THREE.Mesh(pool.unitCyl, this._chuteDropMats.bagDark);
      neck.castShadow = false;
      neck.receiveShadow = false;
      neck.raycast = () => {};
      neck.position.y = 0.52;
      neck.scale.set(0.32, 0.24, 0.32);
      g.add(body, bag, neck);
      g.userData = { body, bag, neck };
      g.visible = false;
      this.chuteSimGroup.add(g);
      this._chuteDropPool.push(g);
    }

    for (let i = 0; i < this._chuteDropPool.length; i++) {
      const slot = this._chuteDropPool[i];
      if (i >= maxVis) {
        slot.visible = false;
        continue;
      }
      const d = list[i];
      const lvId = d.levelId || 'lv-1';
      const stLv = this._spatialLvState?.get(lvId);
      const lvShown = stLv ? (stLv.curOp > 0.04) : (this.store?.isLevelShown ? this.store.isLevelShown(lvId) : true);
      if (!lvShown && !d.upperShown) {
        slot.visible = false;
        continue;
      }
      const expY = stLv ? stLv.curY : ((this.store?.getLevelExplodeOffsetMm?.(lvId) || 0) * MM_TO_M);
      const sz = Math.max(0.14, Math.min(1.05, Number(d.sizeM) || 0.35));
      slot.visible = true;
      slot.position.set((Number(d.x) || 0) * MM_TO_M, (Number(d.z) || 0) * MM_TO_M + expY, (Number(d.y) || 0) * MM_TO_M);
      slot.rotation.set(Number(d.pitchRad) || 0, Number(d.yawRad) || 0, Number(d.rollRad) || 0);

      const { body, bag, neck } = slot.userData;
      const isCarton = d.kind === 'carton';
      body.visible = isCarton;
      bag.visible = !isCarton;
      neck.visible = !isCarton;
      if (isCarton) {
        body.scale.set(sz * 1.12, sz * 0.76, sz * 0.92);
        body.material = d.jammed
          ? this._chuteDropMats.jamRed
          : (d.slowJam ? this._chuteDropMats.jamWarn : this._chuteDropMats.carton);
      } else {
        const bagMat = d.jammed
          ? this._chuteDropMats.jamRed
          : (d.slowJam
              ? this._chuteDropMats.jamWarn
              : (d.kind === 'bag_green' ? this._chuteDropMats.bagGreen : this._chuteDropMats.bagDark));
        bag.scale.set(sz * 0.96, sz * 1.04, sz * 0.96);
        bag.material = bagMat;
        neck.position.y = sz * 0.50;
        neck.scale.set(sz * 0.32, sz * 0.24, sz * 0.32);
        neck.material = bagMat;
      }
    }
    this.requestRender();
  }

  /**
   * Vẽ tập các đường gióng căn khoảng cách (Reference Line — phím L: ngang XY & đo chiều cao Z) đã chốt.
   * Hoàn toàn độc lập khỏi mô phỏng & vật cản; tự động ẩn trong chế độ Trình chiếu.
   */
  setGuideLinesOverlay(lines = [], elevMm = 0) {
    if (!this.guideLinesGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.guideLinesGroup);
    if (!Array.isArray(lines) || !lines.length) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const baseElevM = (Number(elevMm) || 0) * MM_TO_M;
    const pool = _getArchPool(THREE);
    const lib = _buildArchMaterials(THREE, pool, null, false);
    const tickPtsHoriz = [];
    const tickPtsVert = [];

    for (const ln of lines) {
      if (!ln) continue;
      const ax = (Number(ln.ax) || 0) * MM_TO_M;
      const az = (Number(ln.ay) || 0) * MM_TO_M;
      const bx = (Number(ln.bx) || 0) * MM_TO_M;
      const bz = (Number(ln.by) || 0) * MM_TO_M;
      const azOffM = Number.isFinite(Number(ln.az)) ? Number(ln.az) * MM_TO_M : 0;
      const bzOffM = Number.isFinite(Number(ln.bz)) ? Number(ln.bz) * MM_TO_M : 0;
      const dx = bx - ax;
      const dz = bz - az;
      const dyRaw = bzOffM - azOffM;
      const horizLenM = Math.hypot(dx, dz);
      const isVertical = Math.abs(dyRaw) >= 0.02 && horizLenM < 0.03;
      const isSloped3D = Math.abs(dyRaw) >= 0.02 && horizLenM >= 0.03;
      const lenM = Math.hypot(dx, dyRaw, dz);
      if (lenM < 0.02) continue;

      const yLift = isVertical ? 0 : 0.058;
      const yA = baseElevM + azOffM + yLift;
      const yB = baseElevM + bzOffM + yLift;

      const lineColor = isVertical ? 0x10b981 : 0x06b6d4;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ax, yA, az),
        new THREE.Vector3(bx, yB, bz)
      ]);
      const mat = new THREE.LineDashedMaterial({
        color: lineColor,
        dashSize: 0.34,
        gapSize: 0.16,
        transparent: true,
        opacity: 0.96,
        depthTest: false
      });
      const lineObj = new THREE.Line(geo, mat);
      lineObj.computeLineDistances();
      lineObj.renderOrder = 24;
      lineObj.raycast = () => {};
      this.guideLinesGroup.add(lineObj);

      if (isVertical) {
        const tick = 0.16;
        tickPtsVert.push(
          new THREE.Vector3(ax - tick, yA, az),
          new THREE.Vector3(ax + tick, yA, az),
          new THREE.Vector3(ax, yA, az - tick),
          new THREE.Vector3(ax, yA, az + tick),
          new THREE.Vector3(bx - tick, yB, bz),
          new THREE.Vector3(bx + tick, yB, bz),
          new THREE.Vector3(bx, yB, bz - tick),
          new THREE.Vector3(bx, yB, bz + tick)
        );
      } else {
        const nx = horizLenM > 1e-4 ? -dz / horizLenM : 0;
        const nz = horizLenM > 1e-4 ? dx / horizLenM : 1;
        const tick = 0.14;
        tickPtsHoriz.push(
          new THREE.Vector3(ax - nx * tick, yA, az - nz * tick),
          new THREE.Vector3(ax + nx * tick, yA, az + nz * tick),
          new THREE.Vector3(bx - nx * tick, yB, bz - nz * tick),
          new THREE.Vector3(bx + nx * tick, yB, bz + nz * tick)
        );
      }

      const dotMat = isVertical ? lib.draftOk : lib.nodeCyan;
      for (const [px, py, pz] of [[ax, yA, az], [bx, yB, bz]]) {
        const dot = new THREE.Mesh(pool.unitSphere, dotMat);
        dot.scale.set(isVertical ? 0.12 : 0.11, isVertical ? 0.12 : 0.04, isVertical ? 0.12 : 0.11);
        dot.position.set(px, py + (isVertical ? 0 : 0.005), pz);
        dot.renderOrder = 25;
        dot.raycast = () => {};
        this.guideLinesGroup.add(dot);
      }

      // Nhãn khoảng cách nổi gọn tại trung điểm đường gióng (VD: 4.50 m hoặc ↕ 3.50 m)
      if (typeof document !== 'undefined') {
        const fmtDist = (m) => (m >= 1 ? `${m.toFixed(2).replace(/\.00$/, '')} m` : `${Math.round(m * 1000)} mm`);
        const lbl = isVertical
          ? `↕ ${fmtDist(Math.abs(dyRaw))}`
          : (isSloped3D ? `${fmtDist(lenM)} · ↕${fmtDist(Math.abs(dyRaw))}` : fmtDist(lenM));
        const cvs = document.createElement('canvas');
        cvs.width = isSloped3D ? 340 : 256;
        cvs.height = 68;
        const ctx = cvs.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, cvs.width, cvs.height);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.strokeStyle = isVertical ? 'rgba(52, 211, 153, 0.94)' : 'rgba(34, 211, 238, 0.92)';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.roundRect(10, 8, cvs.width - 20, cvs.height - 16, 16);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = isVertical ? '#d1fae5' : '#e0f2fe';
          ctx.font = '700 30px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, cvs.width * 0.5, cvs.height * 0.5 + 1);
          const tex = new THREE.CanvasTexture(cvs);
          tex.userData = { _sharedCached: false };
          const spMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
          spMat.userData = { _sharedCached: false };
          const sp = new THREE.Sprite(spMat);
          sp.position.set(
            (ax + bx) * 0.5 + (isVertical ? 0.38 : 0),
            (yA + yB) * 0.5 + (isVertical ? 0 : 0.24),
            (az + bz) * 0.5
          );
          sp.scale.set(isSloped3D ? 1.85 : 1.38, 0.37, 1);
          sp.renderOrder = 27;
          sp.raycast = () => {};
          this.guideLinesGroup.add(sp);
        }
      }
    }

    if (tickPtsHoriz.length) {
      const tGeo = new THREE.BufferGeometry().setFromPoints(tickPtsHoriz);
      const tMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.95, depthTest: false });
      const tLs = new THREE.LineSegments(tGeo, tMat);
      tLs.renderOrder = 25;
      tLs.raycast = () => {};
      this.guideLinesGroup.add(tLs);
    }
    if (tickPtsVert.length) {
      const tvGeo = new THREE.BufferGeometry().setFromPoints(tickPtsVert);
      const tvMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.96, depthTest: false });
      const tvLs = new THREE.LineSegments(tvGeo, tvMat);
      tvLs.renderOrder = 25;
      tvLs.raycast = () => {};
      this.guideLinesGroup.add(tvLs);
    }
    this.guideLinesGroup.visible = !this._presentationActive;
    this.requestRender();
  }

  /**
   * Vẽ nét nháp đường gióng đang kéo (hỗ trợ cả ngang XY lẫn đo chiều cao thẳng đứng Z; 0 cấp phát CanvasTexture mỗi khung hình).
   */
  setGuideDraftOverlay(draftLine = null, elevMm = 0) {
    if (!this.guideDraftGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.guideDraftGroup);
    if (!draftLine) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const baseElevM = (Number(elevMm) || 0) * MM_TO_M;
    const pool = _getArchPool(THREE);
    const lib = _buildArchMaterials(THREE, pool, null, false);
    const ax = (Number(draftLine.ax) || 0) * MM_TO_M;
    const az = (Number(draftLine.ay) || 0) * MM_TO_M;
    const azOffM = Number.isFinite(Number(draftLine.az)) ? Number(draftLine.az) * MM_TO_M : 0;
    const bzOffM = Number.isFinite(Number(draftLine.bz)) ? Number(draftLine.bz) * MM_TO_M : azOffM;
    const isVertDraft = Boolean(draftLine.vertical) || (Math.abs(bzOffM - azOffM) >= 0.02 && (!Number.isFinite(draftLine.bx) || Math.hypot((Number(draftLine.bx) || 0) * MM_TO_M - ax, (Number(draftLine.by) || 0) * MM_TO_M - az) < 0.03));
    const yLift = isVertDraft ? 0 : 0.064;
    const yA = baseElevM + azOffM + yLift;
    const yB = baseElevM + bzOffM + yLift;

    const startDot = new THREE.Mesh(pool.unitSphere, isVertDraft ? lib.draftOk : lib.draftWarn);
    startDot.scale.set(0.16, isVertDraft ? 0.16 : 0.05, 0.16);
    startDot.position.set(ax, yA + (isVertDraft ? 0 : 0.004), az);
    startDot.renderOrder = 26;
    startDot.raycast = () => {};
    this.guideDraftGroup.add(startDot);

    if (Number.isFinite(draftLine.bx) && Number.isFinite(draftLine.by)) {
      const bx = Number(draftLine.bx) * MM_TO_M;
      const bz = Number(draftLine.by) * MM_TO_M;
      const lenM = Math.hypot(bx - ax, bzOffM - azOffM, bz - az);
      if (lenM >= 0.01) {
        const geo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(ax, yA, az),
          new THREE.Vector3(bx, yB, bz)
        ]);
        const mat = new THREE.LineDashedMaterial({
          color: isVertDraft ? 0x10b981 : 0xf59e0b,
          dashSize: 0.28,
          gapSize: 0.14,
          transparent: true,
          opacity: 0.98,
          depthTest: false
        });
        const lineObj = new THREE.Line(geo, mat);
        lineObj.computeLineDistances();
        lineObj.renderOrder = 26;
        lineObj.raycast = () => {};
        this.guideDraftGroup.add(lineObj);

        if (isVertDraft) {
          const tick = 0.18;
          const capGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(ax - tick, yA, az), new THREE.Vector3(ax + tick, yA, az),
            new THREE.Vector3(bx - tick, yB, bz), new THREE.Vector3(bx + tick, yB, bz)
          ]);
          const capMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.98, depthTest: false });
          const capLs = new THREE.LineSegments(capGeo, capMat);
          capLs.renderOrder = 26;
          capLs.raycast = () => {};
          this.guideDraftGroup.add(capLs);
        }

        const endDot = new THREE.Mesh(pool.unitSphere, isVertDraft ? lib.draftOk : lib.draftWarn);
        endDot.scale.set(0.16, isVertDraft ? 0.16 : 0.05, 0.16);
        endDot.position.set(bx, yB + (isVertDraft ? 0 : 0.004), bz);
        endDot.renderOrder = 26;
        endDot.raycast = () => {};
        this.guideDraftGroup.add(endDot);
      }
    }
    this.guideDraftGroup.visible = !this._presentationActive;
    this.requestRender();
  }

  /**
   * Hiển thị mốc điểm A–B hiệu chuẩn tỷ lệ 2 điểm trên mặt sàn tầng đang chọn (dùng pool _sharedCached).
   */
  setUnderlayCalibrationOverlay(ptsMm = [], elevMm = 0) {
    if (!this.routeDraftGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.routeDraftGroup);
    if (!Array.isArray(ptsMm) || !ptsMm.length) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const pool = _getArchPool(THREE);
    const lib = _buildArchMaterials(THREE, pool, null, false);
    const yM = (Number(elevMm) || 0) * MM_TO_M + 0.08;
    const ptsM = ptsMm.map(pt => new THREE.Vector3((Number(pt.x) || 0) * MM_TO_M, yM, (Number(pt.y) || 0) * MM_TO_M));

    for (let i = 0; i < ptsM.length; i++) {
      const sp = new THREE.Mesh(pool.unitSphere, lib.nodeCyan);
      sp.scale.set(0.32, 0.32, 0.32);
      sp.position.copy(ptsM[i]);
      this.routeDraftGroup.add(sp);
    }
    if (ptsM.length >= 2) {
      const p0 = ptsM[0];
      const p1 = ptsM[1];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz);
      if (len >= 0.05) {
        const bar = new THREE.Mesh(pool.unitBox, lib.nodeCyan);
        bar.scale.set(0.08, 0.04, len);
        bar.position.set((p0.x + p1.x) * 0.5, yM, (p0.z + p1.z) * 0.5);
        bar.rotation.y = Math.atan2(dx, dz);
        this.routeDraftGroup.add(bar);
      }
    }
    this.requestRender();
  }

  /**
   * Vẽ các tia gióng căn hàng thông minh kiểu PowerPoint / Excel trực tiếp trên mặt sàn 3D
   */
  setAlignmentGuides(guides = [], elevMm = 0) {
    if (!this.guideGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.guideGroup);
    if (!guides.length) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const y = elevMm * MM_TO_M + 0.04;
    const alignPts = [];
    const spacePts = [];
    const otrackPts = [];

    for (const g of guides) {
      const target = g.kind === 'otrack' ? otrackPts : (g.kind === 'spacing' ? spacePts : alignPts);
      target.push(
        new THREE.Vector3(g.x1 * MM_TO_M, y, g.y1 * MM_TO_M),
        new THREE.Vector3(g.x2 * MM_TO_M, y, g.y2 * MM_TO_M)
      );
    }

    if (alignPts.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(alignPts);
      const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf43f5e }));
      this.guideGroup.add(line);
    }
    if (spacePts.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(spacePts);
      const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xfbbf24 }));
      this.guideGroup.add(line);
    }
    if (otrackPts.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(otrackPts);
      const mat = new THREE.LineDashedMaterial({
        color: 0x10b981,
        dashSize: 0.30,
        gapSize: 0.16,
        transparent: true,
        opacity: 0.94,
        depthTest: false
      });
      const line = new THREE.LineSegments(geo, mat);
      line.computeLineDistances();
      line.renderOrder = 25;
      this.guideGroup.add(line);
    }
    this.requestRender();
  }

  /**
   * Project factory coordinate (xMm, yMm, elevMm) into viewport client pixel coords { x, y, visible }
   */
  projectMmToScreen(xMm, yMm, elevMm = 0) {
    if (!this.THREE || !this.camera || !this.canvas) return { x: 0, y: 0, visible: false };
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0, visible: false };
    const v = new this.THREE.Vector3(xMm * MM_TO_M, elevMm * MM_TO_M, yMm * MM_TO_M);
    v.project(this.camera);
    if (v.z > 1 || v.z < -1) return { x: 0, y: 0, visible: false };
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      visible: true
    };
  }

  /**
   * Draw AutoCAD-style 3D dimension lines (main bar + perpendicular witness legs + 45-deg ticks)
   * segments: [{ ax, ay, bx, by, elevMm?, offsetMm?, color? }]
   */
  setCadDimLines(segments = []) {
    if (!this.cadDimGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.cadDimGroup);
    if (!segments || !segments.length) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const byColor = new Map();
    const pushSeg = (colHex, p1, p2) => {
      let arr = byColor.get(colHex);
      if (!arr) { arr = []; byColor.set(colHex, arr); }
      arr.push(p1, p2);
    };

    for (const seg of segments) {
      const dx = (seg.bx ?? 0) - (seg.ax ?? 0);
      const dy = (seg.by ?? 0) - (seg.ay ?? 0);
      const len = Math.hypot(dx, dy);
      if (len < 10) continue;
      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy;
      const ny = ux;
      const off = Number(seg.offsetMm || 0);
      const ext = off !== 0 ? (Math.sign(off) * 70) : 0;
      const tick = Math.min(95, Math.max(45, len * 0.04));
      const y = (seg.elevMm || 0) * MM_TO_M + 0.055;
      const col = seg.color ?? 0x0ea5e9;

      const dAx = seg.ax + nx * off;
      const dAy = seg.ay + ny * off;
      const dBx = seg.bx + nx * off;
      const dBy = seg.by + ny * off;

      // Main CAD dimension line
      pushSeg(col,
        new THREE.Vector3(dAx * MM_TO_M, y, dAy * MM_TO_M),
        new THREE.Vector3(dBx * MM_TO_M, y, dBy * MM_TO_M)
      );

      // Perpendicular witness / extension lines if offset away from geometry
      if (Math.abs(off) > 15) {
        pushSeg(col,
          new THREE.Vector3(seg.ax * MM_TO_M, y, seg.ay * MM_TO_M),
          new THREE.Vector3((dAx + nx * ext) * MM_TO_M, y, (dAy + ny * ext) * MM_TO_M)
        );
        pushSeg(col,
          new THREE.Vector3(seg.bx * MM_TO_M, y, seg.by * MM_TO_M),
          new THREE.Vector3((dBx + nx * ext) * MM_TO_M, y, (dBy + ny * ext) * MM_TO_M)
        );
      }

      // Crisp 45-degree AutoCAD tick marks at both endpoints
      const tx = (ux + nx) * 0.7071 * tick;
      const ty = (uy + ny) * 0.7071 * tick;
      pushSeg(col,
        new THREE.Vector3((dAx - tx) * MM_TO_M, y, (dAy - ty) * MM_TO_M),
        new THREE.Vector3((dAx + tx) * MM_TO_M, y, (dAy + ty) * MM_TO_M)
      );
      pushSeg(col,
        new THREE.Vector3((dBx - tx) * MM_TO_M, y, (dBy - ty) * MM_TO_M),
        new THREE.Vector3((dBx + tx) * MM_TO_M, y, (dBy + ty) * MM_TO_M)
      );
    }

    for (const [col, pts] of byColor.entries()) {
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.95,
        depthTest: false
      });
      const ls = new THREE.LineSegments(geo, mat);
      ls.renderOrder = 26;
      this.cadDimGroup.add(ls);
    }
    this.requestRender();
  }

  _scheduleRebuild() {
    if (this._rebuildScheduled) return;
    this._rebuildScheduled = true;
    requestAnimationFrame(() => {
      this._rebuildScheduled = false;
      this.rebuildScene();
    });
  }

  _scheduleGlbReadyRebuild() {
    if (this._glbRebuildTimer) return;
    this._glbRebuildTimer = setTimeout(() => {
      this._glbRebuildTimer = null;
      this._scheduleRebuild();
    }, 140);
  }

  _buildThreeFactory() {
    const THREE = this.THREE;
    // Detach before disposal. A dimmed layer may still point at a temporary material.
    const retained = this._blueprintUnderlayGroups;
    if (retained?.size) {
      for (const group of retained.values()) {
        group.removeFromParent();
        group.traverse(obj => {
          const original = this._dimmedMatCache?.get(obj)?.orig;
          if (original) obj.material = original;
        });
      }
      this._blueprintUnderlayGroups = new Map();
    }
    this._clearRootGroup();

    const themePal = this._getThemePalette();
    const lightTheme = themePal.isLight;
    this.applyVisualTheme();

    const fac = this.store.factory;
    const W = fac.meta.width * MM_TO_M;
    const D = fac.meta.depth * MM_TO_M;
    const hasIsolate = Boolean(this.store.isolateTarget);
    const freezeStaticTree = (obj) => {
      if (!obj) return;
      obj.updateMatrix?.();
      obj.matrixAutoUpdate = false;
      obj.traverse?.((ch) => {
        if (ch === obj) return;
        ch.updateMatrix?.();
        ch.matrixAutoUpdate = false;
      });
    };

    // 1. Các tấm sàn phân loại theo từng Tầng & Xưởng (luôn dựng đủ các tầng/xưởng để chuyển cảnh & mờ X-Ray 60 FPS không khựng!)
    const slabs = fac.slabs || [];
    const slabCutoutParts = (fac.parts || []).filter(p => p && (
      p.cutsUpperSlab ||
      (isTrashChutePart(p) && p.cutsUpperSlab !== false) ||
      p.assetId === 'FAC_FREIGHT_ELEVATOR_01' ||
      p.shape === 'stairs' ||
      p.shape === 'stairs_l' ||
      p.shape === 'stairs_u' ||
      p.shape === 'elevator' ||
      p.traits?.elevator ||
      p.contract?.traits?.elevator
    ));
    for (const s of slabs) {
      const lvId = s.levelId || 'lv-1';
      const slabMode = this.store.getSlabDisplayState
        ? this.store.getSlabDisplayState(s)
        : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
      if (hasIsolate && (!this.store.isLevelShown(lvId) || slabMode === 'hidden')) continue;
      const slabInteractive = this.store.isSlabInteractive
        ? this.store.isSlabInteractive(s)
        : (this.store.isLevelInteractive ? this.store.isLevelInteractive(lvId) : (slabMode === 'full'));
      const wsId = this.store.resolveWorkshopIdForSlab ? this.store.resolveWorkshopIdForSlab(s) : null;
      const hostGrp = this._getOrCreateWorkshopGroup(lvId, wsId);
      const realElev = (this.store.getLevelById(lvId)?.elevation || 0) + (Number(s.z) || 0);
      const isSelSlab = slabInteractive && this.store.selectedSlabId === s.id;
      const slabGrp = this.floorSystem.buildSlabMesh(
        s,
        realElev,
        realElev,
        slabCutoutParts,
        fac.levels || [],
        isSelSlab
      );
      slabGrp.traverse(m => {
        if (m.isMesh) this.slabPickables.push(m);
      });
      freezeStaticTree(slabGrp);
      hostGrp.add(slabGrp);
      // Chữ sơn phẳng trên mặt tấm sàn (nếu người dùng nhập slab.floorLabel)
      const slabLbl = String(s.floorLabel || '').trim();
      if (slabLbl) {
        const wM = Math.max(1.0, (s.w || 4000) * MM_TO_M);
        const dM = Math.max(1.0, (s.d || 4000) * MM_TO_M);
        const stMesh = this._createFloorStencilMesh(THREE, slabLbl, {
          accent: '#38bdf8',
          textColor: '#f1f5f9',
          bgFill: 'rgba(11, 19, 34, 0.58)',
          maxW: Math.min(wM * 0.72, 5.4),
          maxD: Math.min(dM * 0.24, 1.2),
          rotDeg: s.floorLabelRot || 0
        });
        if (stMesh) {
          stMesh.position.set(
            (s.x + s.w * 0.5) * MM_TO_M,
            realElev * MM_TO_M + 0.008,
            (s.y + s.d * 0.5) * MM_TO_M
          );
          stMesh.userData.slabId = s.id;
          freezeStaticTree(stMesh);
          hostGrp.add(stMesh);
        }
      }
      if (isSelSlab) {
        this._addRectExcelHandles('slab', s.id, s.x, s.y, s.w, s.d, realElev * MM_TO_M + 0.005, hostGrp);
      }
    }

    // 1b. Nắp mái đóng nhanh theo từng xưởng (đặt khít đỉnh tường riêng của xưởng đó, tự bỏ qua nếu xưởng đã có sàn tầng trên đè kín)
    const allWorkshops3d = this.store.getWorkshops ? this.store.getWorkshops() : [];
    for (const ws of allWorkshops3d) {
      if (!ws || !ws.roofEnabled) continue;
      if (this.store.hasWorkshopUpperCoverage?.(ws.id)) continue;
      const lvId = ws.levelId || 'lv-1';
      const wsMode = (this.store.spatialScopeMode === 'workshop' && this.store.getWorkshopDisplayMode)
        ? this.store.getWorkshopDisplayMode(ws.id)
        : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
      if (hasIsolate && (!this.store.isLevelShown(lvId) || wsMode === 'hidden')) continue;
      const lvRealElevMm = this.store.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(lvId)
        : (this.store.getLevelById(lvId)?.elevation || 0);
      const wallTopMm = this.store.computeWorkshopWallTopStepMm
        ? this.store.computeWorkshopWallTopStepMm(ws.id, lvId)
        : (this.store.getLevelById(lvId)?.height || 3600);
      const roofGrp = this._buildWorkshopRoofCap3D(THREE, ws, lvRealElevMm + wallTopMm);
      if (roofGrp) {
        const hostGrp = this._getOrCreateWorkshopGroup(lvId, ws.id);
        freezeStaticTree(roofGrp);
        hostGrp.add(roofGrp);
      }
    }

    // 2. Lưới tọa độ tham chiếu & Khung điểm neo đỉnh tường tầng dưới (tách nhóm độc lập để chuyển tầng trong <0.2ms!)
    this._syncActiveFloorGuides();

    // 3. Các tấm ảnh mặt sàn thực tế đã nắn phẳng (Floor Homography Tiles)
    if (this.floorTexCache?.size) {
      const sources = new Map((fac.floorTiles || []).map(tile => [tile.id, tile.dataUrl]));
      for (const [id, tex] of this.floorTexCache) {
        if (sources.has(id) && sources.get(id) === tex._tileSource) continue;
        this.floorTexCache.delete(id);
        tex.dispose();
      }
    }
    if (this.store.isLayerVisible('7_FLOOR_IMG') && fac.floorTiles?.length) {
      const loader = new THREE.TextureLoader();
      for (const tile of fac.floorTiles) {
        let tex = this.floorTexCache.get(tile.id);
        if (!tex) {
          tex = loader.load(tile.dataUrl, () => this.requestRender());
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.userData = { ...(tex.userData || {}), _sharedCached: true };
          tex._tileSource = tile.dataUrl;
          this.floorTexCache.set(tile.id, tex);
        }
        const planeGeo = new THREE.PlaneGeometry(tile.w * MM_TO_M, tile.h * MM_TO_M);
        const planeMat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: tile.opacity ?? 0.82
        });
        const mesh = new THREE.Mesh(planeGeo, planeMat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set((tile.x + tile.w * 0.5) * MM_TO_M, 0.018, (tile.y + tile.h * 0.5) * MM_TO_M);
        this.rootGroup.add(mesh);
      }
    }

    // 3b. Các Ô Vạch Kẻ Sàn 5S Chuẩn Nhà Xưởng
    if (this.store.isLayerVisible('2_WALKWAY') && Array.isArray(fac.floorMarkings)) {
      for (const fm of fac.floorMarkings) {
        const lvId = fm.levelId || 'lv-1';
        const lvMode = this.store.getFloorMarkingDisplayState
          ? this.store.getFloorMarkingDisplayState(fm)
          : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
        if (hasIsolate && (!this.store.isLevelShown(lvId) || lvMode === 'hidden')) continue;
        const lvInteractive = this.store.isMarkingInteractive
          ? this.store.isMarkingInteractive(fm)
          : (this.store.isLevelInteractive ? this.store.isLevelInteractive(lvId) : (lvMode === 'full'));
        const fmWsId = this.store.resolveWorkshopIdForPoint
          ? this.store.resolveWorkshopIdForPoint(lvId, fm.x + (fm.w || 1500) * 0.5, fm.y + (fm.d || 1500) * 0.5)
          : null;
        const lvGrp = this._getOrCreateWorkshopGroup(lvId, fmWsId);
        const lvY = (this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(lvId) : this.store.getLevelElevationMm(lvId)) * MM_TO_M;
        const spec = FLOOR_MARKING_BY_ID[fm.markingType] || FLOOR_MARKING_TYPES[0];
        const isSelFm = lvInteractive && this.store.selectedMarkingId === fm.id;

        const wM = Math.max(0.4, (fm.w || 1500) * MM_TO_M);
        const dM = Math.max(0.4, (fm.d || 1500) * MM_TO_M);
        const cx = (fm.x + fm.w * 0.5) * MM_TO_M;
        const cz = (fm.y + fm.d * 0.5) * MM_TO_M;
        const ySurf = lvY + 0.013;

        const fmGrp = new THREE.Group();
        // Mặt nền trong ô (sọc chéo kẹo Giáng sinh Đỏ-Trắng / Vàng-Đen hoặc sơn phủ bán trong suốt)
        let fillMat;
        const isRubberMat = spec.stripe === 'rubber_mat';
        if (isRubberMat) {
          const baseTex = this._getStripeTexture('rubber_mat');
          const tex = baseTex.clone();
          tex.userData = { _sharedCached: false };
          tex.needsUpdate = true;
          tex.repeat.set(Math.max(1, wM * 2.2), Math.max(1, dM * 2.2));
          fillMat = new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.78,
            metalness: 0.08
          });
        } else if (spec.stripe === 'red_white' || spec.stripe === 'yellow_black') {
          const baseTex = this._getStripeTexture(spec.stripe);
          const tex = baseTex.clone();
          tex.userData = { _sharedCached: false };
          tex.needsUpdate = true;
          tex.repeat.set(Math.max(1, wM * 1.6), Math.max(1, dM * 1.6));
          fillMat = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            opacity: 0.72,
            depthWrite: false
          });
        } else {
          const fillOp = isSelFm ? Math.min(0.32, spec.fillAlpha + 0.12) : spec.fillAlpha;
          fillMat = this._getBasicMat(spec.fillColor, fillOp, false);
        }
        const padMesh = new THREE.Mesh(this.unitBox, fillMat);
        padMesh.scale.set(wM, isRubberMat ? 0.012 : 0.004, dM);
        padMesh.position.set(cx, isRubberMat ? ySurf + 0.004 : ySurf, cz);
        padMesh.receiveShadow = isRubberMat;
        padMesh.userData.markingId = fm.id;
        this.markingPickables.push(padMesh);
        fmGrp.add(padMesh);

        // 4 đường sơn viền sắc nét quanh ô vạch sàn (rộng 7cm)
        const tapeW = isSelFm ? 0.11 : 0.07;
        const borderCol = isSelFm ? '#38bdf8' : spec.borderColor;
        const borderMat = this._getBasicMat(borderCol, 1.0, true);
        const topTape = new THREE.Mesh(this.unitBox, borderMat);
        topTape.scale.set(wM, 0.007, tapeW);
        topTape.position.set(cx, ySurf + 0.002, cz - dM * 0.5 + tapeW * 0.5);
        const botTape = new THREE.Mesh(this.unitBox, borderMat);
        botTape.scale.set(wM, 0.007, tapeW);
        botTape.position.set(cx, ySurf + 0.002, cz + dM * 0.5 - tapeW * 0.5);
        const leftTape = new THREE.Mesh(this.unitBox, borderMat);
        leftTape.scale.set(tapeW, 0.007, dM);
        leftTape.position.set(cx - wM * 0.5 + tapeW * 0.5, ySurf + 0.002, cz);
        const rightTape = new THREE.Mesh(this.unitBox, borderMat);
        rightTape.scale.set(tapeW, 0.007, dM);
        rightTape.position.set(cx + wM * 0.5 - tapeW * 0.5, ySurf + 0.002, cz);
        for (const tp of [topTape, botTape, leftTape, rightTape]) {
          tp.userData.markingId = fm.id;
          fmGrp.add(tp);
        }

        // Vạch cảnh báo ESD có thêm viền sọc vàng-đen ở 4 góc để nhận diện chuẩn nhà máy điện tử
        if (spec.stripe === 'esd_border') {
          const blkMat = this._getBasicMat('#111827', 1.0, true);
          const cLen = Math.min(0.45, Math.min(wM, dM) * 0.25);
          for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const c1 = new THREE.Mesh(this.unitBox, blkMat);
            c1.scale.set(cLen, 0.009, tapeW * 0.7);
            c1.position.set(cx + sx * (wM * 0.5 - cLen * 0.5), ySurf + 0.004, cz + sz * (dM * 0.5 - tapeW * 0.5));
            fmGrp.add(c1);
          }
        }

        // Nhãn khu vực Chuyền XXX-AAA / Điểm tập kết: TỰ ĐỘNG SƠN CHỮ PHẲNG TRỰC TIẾP TRÊN MẶT VẠCH 5S (ẩn nhãn nổi Sprite!)
        const customFloorLbl = String(fm.floorLabel || '').trim();
        const rawLbl = String(fm.label || '').trim();
        let badgeTxt = customFloorLbl;
        if (!badgeTxt) {
          if (rawLbl && (fm.markingType === 'yellow_zone' || fm.markingType === 'yellow_esd')) {
            const parsedLine = parseLineZoneTag(rawLbl);
            const lineDisplay = parsedLine.lineCode
              ? formatLineLabel(parsedLine.lineCode, false, parsedLine.segmentNote || '')
              : rawLbl;
            badgeTxt = spec.badgePrefix ? `${spec.badgePrefix} · ${lineDisplay}` : lineDisplay;
          } else {
            badgeTxt = rawLbl && spec.badgePrefix
              ? `${spec.badgePrefix} · ${rawLbl}`
              : (rawLbl || spec.badgePrefix || '');
          }
        }
        if (badgeTxt) {
          const isLargeLineZone = wM >= 4.2 && dM >= 3.0;
          const stMesh = this._createFloorStencilMesh(THREE, badgeTxt, {
            accent: spec.borderColor || '#facc15',
            textColor: '#f8fafc',
            bgFill: 'rgba(11, 19, 34, 0.78)',
            maxW: isLargeLineZone ? Math.min(wM * 0.44, 3.8) : Math.max(0.65, wM - 0.18),
            maxD: isLargeLineZone ? Math.min(dM * 0.16, 0.68) : Math.max(0.28, dM - 0.18),
            rotDeg: fm.floorLabelRot || 0
          });
          if (stMesh) {
            // Với vùng chuyền lớn (VD: ESD-01), đặt chữ gọn sát mép trước-trái để không bị băng tải giữa ô che mất!
            const posX = isLargeLineZone ? (cx - wM * 0.5 + Math.min(2.2, wM * 0.24)) : cx;
            const posZ = isLargeLineZone ? (cz + dM * 0.5 - Math.min(0.52, dM * 0.12)) : cz;
            stMesh.position.set(posX, ySurf + 0.008, posZ);
            stMesh.userData.markingId = fm.id;
            fmGrp.add(stMesh);
          }
        }

        freezeStaticTree(fmGrp);
        lvGrp.add(fmGrp);
        if (isSelFm) {
          this._addRectExcelHandles('marking', fm.id, fm.x, fm.y, fm.w, fm.d, ySurf + 0.006, lvGrp);
        }
      }
    }

    // 4. Tường & Lối đi Vạch Vàng 5S theo từng Tầng & Xưởng (Hỗ trợ Cutaway Walls tự hạ thấp kính trong suốt để dễ kéo thả)
    for (const path of fac.paths || []) {
      if (!this.store.isLayerVisible(path.layer) || !path.points || path.points.length < 2) continue;
      const st = hasIsolate ? this.store.getPathDisplayState(path) : 'full';
      if (hasIsolate && st === 'hidden') continue;
      const pathLvId = path.levelId || 'lv-1';
      const pathInteractive = this.store.isPathInteractive
        ? this.store.isPathInteractive(path)
        : (this.store.isLevelInteractive ? this.store.isLevelInteractive(pathLvId) : (st === 'full'));
      const pathWsIds = this.store.resolveWorkshopIdsForPath ? this.store.resolveWorkshopIdsForPath(path) : [];
      let pathWsId = pathWsIds[0] || null;
      if (pathWsIds.length > 1) {
        pathWsId = pathWsIds.find(id => this.store.getWorkshopDisplayMode?.(id) === 'full') ||
          (this.store.activeWorkshopId && pathWsIds.includes(this.store.activeWorkshopId) ? this.store.activeWorkshopId : pathWsIds[0]);
      }
      const pathLvGrp = this._getOrCreateWorkshopGroup(pathLvId, pathWsId);
      const lvY = (this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(pathLvId) : this.store.getLevelElevationMm(pathLvId)) * MM_TO_M;

      for (let i = 0; i < path.points.length - 1; i++) {
        const a = path.points[i];
        const b = path.points[i + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y) * MM_TO_M;
        if (len < 0.05) continue;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const cx = (a.x + b.x) * 0.5 * MM_TO_M;
        const cz = (a.y + b.y) * 0.5 * MM_TO_M;

        if (path.kind === 'walkway' || path.kind === 'aisle_5s') {
          const isSelPath = pathInteractive && this.store.selectedPathId === path.id;
          const ww = (path.width || 1500) * MM_TO_M;
          const laneGrp = new THREE.Group();
          laneGrp.position.set(cx, lvY + 0.015, cz);
          laneGrp.rotation.y = -ang;

          // Nền lòng đường lối đi vàng nhạt
          const fillMat = new THREE.MeshBasicMaterial({
            color: isSelPath ? '#38bdf8' : '#eab308',
            transparent: true,
            opacity: st === 'ghost' ? 0.04 : (isSelPath ? 0.26 : 0.11),
            depthWrite: false
          });
          const m = new THREE.Mesh(this.unitBox, fillMat);
          m.scale.set(len, 0.005, ww);
          m.userData.pathId = path.id;
          this.aislePickables.push(m);
          laneGrp.add(m);

          // 2 vạch sơn vàng sắc nét hai bên mép lối đi (chuẩn 5S nhà máy)
          if (st !== 'ghost') {
            const lineMat = new THREE.MeshBasicMaterial({ color: isSelPath ? '#38bdf8' : '#facc15' });
            const lineW = 0.08;
            for (const side of [-1, 1]) {
              const rail = new THREE.Mesh(this.unitBox, lineMat);
              rail.scale.set(len, 0.008, lineW);
              rail.position.set(0, 0.003, side * (ww * 0.5 - lineW * 0.5));
              rail.userData.pathId = path.id;
              this.aislePickables.push(rail);
              laneGrp.add(rail);
            }
            // Vạch mũi tên dẫn hướng Flow dọc tim đường (1 chiều = chevron chữ V, 2 chiều = vạch tim đứt nét)
            const stepM = 2.0;
            const nMarks = Math.max(1, Math.floor(len / stepM));
            for (let k = 0; k < nMarks; k++) {
              const lx = -len * 0.5 + (k + 0.5) * (len / nMarks);
              if (path.flowDir === 'forward') {
                const armL = Math.min(0.32, ww * 0.24);
                const c1 = new THREE.Mesh(this.unitBox, lineMat);
                c1.scale.set(armL, 0.008, 0.055);
                c1.position.set(lx, 0.004, -armL * 0.30);
                c1.rotation.y = -0.62;
                const c2 = new THREE.Mesh(this.unitBox, lineMat);
                c2.scale.set(armL, 0.008, 0.055);
                c2.position.set(lx, 0.004, armL * 0.30);
                c2.rotation.y = 0.62;
                laneGrp.add(c1, c2);
              } else {
                const dash = new THREE.Mesh(this.unitBox, lineMat);
                dash.scale.set(Math.min(0.45, len * 0.35), 0.007, 0.05);
                dash.position.set(lx, 0.003, 0);
                laneGrp.add(dash);
              }
            }
            // Chữ sơn phẳng dọc theo đoạn dài nhất của lối đi Vạch Vàng (nếu có path.floorLabel)
            const aisleLbl = String(path.floorLabel || '').trim();
            if (aisleLbl && i === 0 && len >= 1.2) {
              const stMesh = this._createFloorStencilMesh(THREE, aisleLbl, {
                accent: '#facc15',
                textColor: '#fef9c3',
                bgFill: 'rgba(11, 19, 34, 0.78)',
                maxW: Math.min(len * 0.72, 3.6),
                maxD: Math.max(0.28, ww * 0.62),
                rotDeg: path.floorLabelRot || 0
              });
              if (stMesh) {
                stMesh.position.set(0, 0.008, 0);
                laneGrp.add(stMesh);
              }
            }
          }
          freezeStaticTree(laneGrp);
          pathLvGrp.add(laneGrp);
        } else {
          if (this.store.hideWalls) continue;
          const isSelWall = pathInteractive && this.store.selectedPathId === path.id;
          const tw = (path.width || 220) * MM_TO_M;
          const rawWallHMm = Number(path.height || 3600);
          // Chỉ khống chế chiều cao tường đỡ theo tầng trên THỰC SỰ có mặt sàn đè lên vùng tường này (tránh cắt tường xưởng cao 9m theo tầng lệch cốt 3.5m của xưởng thấp cạnh bên!)
          const levelsSorted = [...(fac.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
          const curLvObj = levelsSorted.find(l => l.id === pathLvId) || null;
          const curElevMm = Number(curLvObj?.elevation || 0);
          const upperLvObj = this._findCoveringUpperLevelForWall(fac, path, curLvObj, levelsSorted);
          const upperShownNow = Boolean(upperLvObj);
          let effWallHMm = rawWallHMm;
          if (upperShownNow && curLvObj) {
            const upperSlabs = (fac.slabs || []).filter(s => (s.levelId || 'lv-1') === upperLvObj.id && (Number(s.z) || 0) <= 350);
            const upperThickMm = upperSlabs.length ? Math.max(120, Number(upperSlabs[0].thickness || 160)) : 160;
            const storySpanMm = Math.max(1200, Number(upperLvObj.elevation || 0) - curElevMm);
            const clearUnderSlabMm = Math.max(800, storySpanMm - upperThickMm);
            if (rawWallHMm >= storySpanMm * 0.70) {
              effWallHMm = clearUnderSlabMm;
            }
          }
          const th = effWallHMm * MM_TO_M;
          const isSupportingLowerFloor = upperShownNow && pathLvId !== (this.store.activeLevelId || 'lv-1');
          const useWallCutaway = Boolean(this.store.cutawayWalls && !isSupportingLowerFloor);
          const pbr = getStudioPbrTextures(THREE);
          const wallGrp = new THREE.Group();
          wallGrp.position.set(cx, lvY, cz);
          wallGrp.rotation.y = -ang;

          // Tự động đục lỗ tường chính xác khi treo cửa sổ hoặc gắn cửa đi trên đúng đoạn tường này
          const segCutouts = computeWallSegmentCutoutsMm(
            a,
            b,
            path.width || 220,
            effWallHMm,
            fac.parts || [],
            pathLvId
          );
          const solidRects = computeSolidWallRectsMm(len * 1000, effWallHMm, segCutouts);

          const getWallEpsMat = (spanLenM, isCurb) => {
            if (isSelWall) return this._getMat('#38bdf8', 'full', true);
            const repX = Math.max(1, Math.min(24, Math.round(spanLenM / 2.4)));
            const cacheKey = `wall_eps|${lightTheme ? 'L' : 'D'}|${isCurb ? 'C' : 'B'}|${repX}`;
            let cached = this.matCache.get(cacheKey);
            if (!cached) {
              const srcMap = lightTheme ? pbr.wallEpsLightMap : pbr.wallEpsDarkMap;
              const srcBump = lightTheme ? pbr.wallEpsLightBump : pbr.wallEpsDarkBump;
              const panelMap = srcMap?.clone?.() || null;
              if (panelMap) {
                panelMap.userData = { ...(panelMap.userData || {}), _sharedCached: true };
                panelMap.repeat.set(repX, 1);
              }
              const panelBump = srcBump?.clone?.() || null;
              if (panelBump) {
                panelBump.userData = { ...(panelBump.userData || {}), _sharedCached: true };
                panelBump.repeat.set(repX, 1);
              }
              cached = isCurb
                ? new THREE.MeshStandardMaterial({
                    color: lightTheme ? 0xf1f5f9 : 0xdbe4ef,
                    map: panelMap,
                    bumpMap: panelBump,
                    bumpScale: 0.008,
                    roughness: 0.52,
                    metalness: 0.08
                  })
                : new THREE.MeshStandardMaterial({
                    color: lightTheme ? 0xf8fafc : 0xe2e8f0,
                    map: panelMap,
                    bumpMap: panelBump,
                    bumpScale: 0.012,
                    roughness: 0.48,
                    metalness: 0.06,
                    envMapIntensity: 0.78
                  });
              cached.userData = { _sharedCached: true };
              this.matCache.set(cacheKey, cached);
            }
            return cached;
          };

          if (st === 'ghost') {
            const ghostMat = this._getMat('#64748b', 'ghost', false);
            if (!this._unitBoxEdgesGeo) {
              this._unitBoxEdgesGeo = new THREE.EdgesGeometry(this.unitBox);
              this._unitBoxEdgesGeo.userData = { _sharedCached: true };
            }
            let ghostEdgeMat = this.matCache.get('wall_ghost_edge');
            if (!ghostEdgeMat) {
              ghostEdgeMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.30 });
              ghostEdgeMat.userData = { _sharedCached: true };
              this.matCache.set('wall_ghost_edge', ghostEdgeMat);
            }
            for (const rect of solidRects) {
              const rx0 = rect.x0 * MM_TO_M - len * 0.5;
              const rx1 = rect.x1 * MM_TO_M - len * 0.5;
              const rLen = Math.max(0.01, rx1 - rx0);
              const rCx = (rx0 + rx1) * 0.5;
              const ry0 = rect.y0 * MM_TO_M;
              const ry1 = rect.y1 * MM_TO_M;
              const rH = Math.max(0.01, ry1 - ry0);
              const m = new THREE.Mesh(this.unitBox, ghostMat);
              m.scale.set(rLen, rH, tw);
              m.position.set(rCx, ry0 + rH * 0.5, 0);
              m.userData.pathId = path.id;
              this.wallPickables.push(m);
              wallGrp.add(m);
              const wEdges = new THREE.LineSegments(this._unitBoxEdgesGeo, ghostEdgeMat);
              wEdges.scale.set(rLen, rH, tw);
              wEdges.position.set(rCx, ry0 + rH * 0.5, 0);
              wallGrp.add(wEdges);
            }
          } else {
            let aoMat = null;
            if (pbr.wallAoTex) {
              const aoCacheKey = `wall_ao|${lightTheme ? 'L' : 'D'}`;
              aoMat = this.matCache.get(aoCacheKey);
              if (!aoMat) {
                aoMat = new THREE.MeshBasicMaterial({
                  map: pbr.wallAoTex,
                  transparent: true,
                  opacity: lightTheme ? 0.58 : 0.72,
                  depthWrite: false,
                  polygonOffset: true,
                  polygonOffsetFactor: -1
                });
                aoMat.userData = { _sharedCached: true };
                this.matCache.set(aoCacheKey, aoMat);
              }
            }

            // Len chân tường Inox 304 chải xước cao 22cm chống va đập xe nâng (giống chuẩn phòng sạch)
            const skirtH = Math.min(0.22, th);
            let skirtMat;
            if (isSelWall) {
              skirtMat = this._getMat('#38bdf8', 'full', true);
            } else {
              skirtMat = this.matCache.get('wall_skirt_inox');
              if (!skirtMat) {
                skirtMat = new THREE.MeshStandardMaterial({
                  color: 0xcbd5e1,
                  metalness: 0.78,
                  roughness: 0.28,
                  roughnessMap: pbr.brushedRoughMap || null,
                  envMapIntensity: 1.05
                });
                skirtMat.userData = { _sharedCached: true };
                this.matCache.set('wall_skirt_inox', skirtMat);
              }
            }

            let cutawayGlassMat = null;
            if (useWallCutaway) {
              const glassKey = `wall_cutaway_glass|${isSelWall ? 'S' : (lightTheme ? 'L' : 'D')}`;
              cutawayGlassMat = this.matCache.get(glassKey);
              if (!cutawayGlassMat) {
                cutawayGlassMat = new THREE.MeshStandardMaterial({
                  color: isSelWall ? 0x38bdf8 : (lightTheme ? 0xe2e8f0 : 0x94a3b8),
                  transparent: true,
                  opacity: isSelWall ? 0.34 : 0.16,
                  roughness: 0.18,
                  metalness: 0.15,
                  depthWrite: false
                });
                cutawayGlassMat.userData = { _sharedCached: true };
                this.matCache.set(glassKey, cutawayGlassMat);
              }
            }

            const curbH = Math.min(0.44, th);
            for (const rect of solidRects) {
              const rx0 = rect.x0 * MM_TO_M - len * 0.5;
              const rx1 = rect.x1 * MM_TO_M - len * 0.5;
              const rLen = Math.max(0.01, rx1 - rx0);
              const rCx = (rx0 + rx1) * 0.5;
              const ry0 = rect.y0 * MM_TO_M;
              const ry1 = rect.y1 * MM_TO_M;

              // Dải bóng góc chân tường mềm chỉ đặt nơi tường chạm sàn (không bắc ngang ô cửa đi)
              if (aoMat && rect.hasBottom) {
                const aoPad = segCutouts.length ? 0.04 : 0.16;
                const aoStrip = new THREE.Mesh(this.unitPlane, aoMat);
                aoStrip.scale.set(rLen + aoPad, 1, tw + 0.54);
                aoStrip.position.set(rCx, 0.005, 0);
                aoStrip.renderOrder = 1;
                wallGrp.add(aoStrip);
              }

              // Len chân tường Inox chỉ phủ phần nằm trong vùng [0 .. skirtH]
              const sk0 = ry0;
              const sk1 = Math.min(ry1, skirtH);
              const skH = sk1 - sk0;
              if (skH > 0.005) {
                const skirt = new THREE.Mesh(this.unitBox, skirtMat);
                skirt.scale.set(rLen, skH, tw + 0.014);
                skirt.position.set(rCx, sk0 + skH * 0.5, 0);
                skirt.castShadow = true;
                skirt.receiveShadow = true;
                skirt.userData.pathId = path.id;
                this.wallPickables.push(skirt);
                wallGrp.add(skirt);
              }

              if (useWallCutaway) {
                // Tường thấp phòng sạch 44cm + kính mờ kiến trúc phía trên (đục rỗng khớp ô cửa sổ/cửa đi)
                const c0 = Math.max(ry0, skirtH);
                const c1 = Math.min(ry1, curbH);
                const cH = c1 - c0;
                if (cH > 0.005) {
                  const curb = new THREE.Mesh(this.unitBox, getWallEpsMat(rLen, true));
                  curb.scale.set(rLen, cH, tw);
                  curb.position.set(rCx, c0 + cH * 0.5, 0);
                  curb.castShadow = true;
                  curb.receiveShadow = true;
                  curb.userData.pathId = path.id;
                  this.wallPickables.push(curb);
                  wallGrp.add(curb);
                }
                const u0 = Math.max(ry0, curbH);
                const u1 = ry1;
                const uH = u1 - u0;
                if (uH > 0.005 && cutawayGlassMat) {
                  const upper = new THREE.Mesh(this.unitBox, cutawayGlassMat);
                  upper.scale.set(rLen, uH, tw * 0.72);
                  upper.position.set(rCx, u0 + uH * 0.5, 0);
                  upper.userData.pathId = path.id;
                  this.wallPickables.push(upper);
                  wallGrp.add(upper);
                }
                if (rect.hasTop && th > curbH) {
                  const cap = new THREE.Mesh(this.unitBox, skirtMat);
                  cap.scale.set(rLen, 0.045, tw * 0.85);
                  cap.position.set(rCx, th - 0.022, 0);
                  wallGrp.add(cap);
                }
              } else {
                const b0 = Math.max(ry0, skirtH);
                const b1 = ry1;
                const bodyH = b1 - b0;
                if (bodyH > 0.005) {
                  const body = new THREE.Mesh(this.unitBox, getWallEpsMat(rLen, false));
                  body.scale.set(rLen, bodyH, tw);
                  body.position.set(rCx, b0 + bodyH * 0.5, 0);
                  body.castShadow = true;
                  body.receiveShadow = true;
                  body.userData.pathId = path.id;
                  this.wallPickables.push(body);
                  wallGrp.add(body);
                }
                if (rect.hasTop) {
                  const cap = new THREE.Mesh(this.unitBox, skirtMat);
                  cap.scale.set(rLen, 0.055, tw + 0.02);
                  cap.position.set(rCx, th - 0.025, 0);
                  wallGrp.add(cap);
                }
              }
            }
          }
          freezeStaticTree(wallGrp);
          pathLvGrp.add(wallGrp);
        }
      }
      if (pathInteractive && this.store.selectedPathId === path.id) {
        this._addPathExcelHandles(path, lvY + 0.02, pathLvGrp);
      }
    }

    // 4b. Trụ bịt góc vuông L / T cho tường (khép kín tuyệt đối khe hở góc ngoài theo chiều dày tường)
    if (!this.store.hideWalls) {
      const wallCornerMap = new Map();
      const levelsSortedC = [...(fac.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
      for (const path of fac.paths || []) {
        if (!path || path.kind !== 'wall') continue;
        if (!this.store.isLayerVisible(path.layer)) continue;
        const zone = fac.zones?.find?.(z => z.id === path.zoneId);
        if (zone && zone.visible === false) continue;
        const pathLvId = path.levelId || 'lv-1';
        const st = hasIsolate ? this.store.getSpatialObjectDisplayMode(path, 'path') : 'full';
        if (hasIsolate && st === 'hidden') continue;
        const pts = path.points || [];
        if (pts.length < 2) continue;

        const tw = (path.width || 220) * MM_TO_M;
        const rawWallHMm = Number(path.height || 3600);
        const curLvObj = levelsSortedC.find(l => l.id === pathLvId) || null;
        const upperLvObj = this._findCoveringUpperLevelForWall(fac, path, curLvObj, levelsSortedC);
        let effWallHMm = rawWallHMm;
        if (upperLvObj && curLvObj) {
          const upperSlabs = (fac.slabs || []).filter(s => (s.levelId || 'lv-1') === upperLvObj.id && (Number(s.z) || 0) <= 350);
          const upperThickMm = upperSlabs.length ? Math.max(120, Number(upperSlabs[0].thickness || 160)) : 160;
          const storySpanMm = Math.max(1200, Number(upperLvObj.elevation || 0) - Number(curLvObj.elevation || 0));
          if (rawWallHMm >= storySpanMm * 0.70) effWallHMm = Math.max(800, storySpanMm - upperThickMm);
        }
        const th = effWallHMm * MM_TO_M;
        const isSupportingLowerFloor = Boolean(upperLvObj) && pathLvId !== (this.store.activeLevelId || 'lv-1');
        const useWallCutaway = Boolean(this.store.cutawayWalls && !isSupportingLowerFloor);
        const lvY = (this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(pathLvId) : this.store.getLevelElevationMm(pathLvId)) * MM_TO_M;

        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) < 30) continue;
          for (const ep of [a, b]) {
            const cKey = `${pathLvId}|${Math.round(ep.x / 20) * 20},${Math.round(ep.y / 20) * 20}`;
            let rec = wallCornerMap.get(cKey);
            if (!rec) {
              rec = { x: ep.x, y: ep.y, lvId: pathLvId, lvY, tw, th, st, useWallCutaway, count: 0 };
              wallCornerMap.set(cKey, rec);
            }
            rec.count++;
            if (tw > rec.tw) rec.tw = tw;
            if (th > rec.th) rec.th = th;
            if (st === 'full') rec.st = 'full';
          }
        }
      }

      if (wallCornerMap.size > 0) {
        const cornerBodyKey = `wall_corner_body_${lightTheme ? 'L' : 'D'}`;
        let cornerBodyMat = this.matCache.get(cornerBodyKey);
        if (!cornerBodyMat) {
          cornerBodyMat = new THREE.MeshStandardMaterial({
            color: lightTheme ? 0xf8fafc : 0xe2e8f0,
            roughness: 0.48,
            metalness: 0.06,
            envMapIntensity: 0.78
          });
          cornerBodyMat.userData = { _sharedCached: true };
          this.matCache.set(cornerBodyKey, cornerBodyMat);
        }
        let cornerSkirtMat = this.matCache.get('wall_skirt_inox');
        if (!cornerSkirtMat) {
          cornerSkirtMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.78, roughness: 0.28, envMapIntensity: 1.05 });
          cornerSkirtMat.userData = { _sharedCached: true };
          this.matCache.set('wall_skirt_inox', cornerSkirtMat);
        }
        for (const rec of wallCornerMap.values()) {
          if (rec.count < 2) continue;
          const wsId = this.store.resolveWorkshopIdForPoint ? this.store.resolveWorkshopIdForPoint(rec.lvId, rec.x, rec.y) : null;
          const targetGrp = this._getOrCreateWorkshopGroup(rec.lvId, wsId);
          const cw = Math.max(0.05, rec.tw - 0.002);
          const cx = rec.x * MM_TO_M;
          const cz = rec.y * MM_TO_M;
          if (rec.st === 'ghost') {
            const gm = new THREE.Mesh(this.unitBox, this._getMat('#64748b', 'ghost', false));
            gm.scale.set(cw, Math.max(0.1, rec.th - 0.002), cw);
            gm.position.set(cx, rec.lvY + rec.th * 0.5, cz);
            targetGrp.add(gm);
          } else {
            const skirtH = Math.min(0.13, rec.th * 0.22);
            const sk = new THREE.Mesh(this.unitBox, cornerSkirtMat);
            sk.scale.set(cw + 0.012, skirtH, cw + 0.012);
            sk.position.set(cx, rec.lvY + skirtH * 0.5, cz);
            targetGrp.add(sk);
            const postH = rec.useWallCutaway ? Math.min(0.92, rec.th) : rec.th;
            const bodyH = Math.max(0.05, postH - skirtH);
            const post = new THREE.Mesh(this.unitBox, cornerBodyMat);
            post.scale.set(cw, bodyH, cw);
            post.position.set(cx, rec.lvY + skirtH + bodyH * 0.5, cz);
            post.castShadow = true;
            post.receiveShadow = true;
            targetGrp.add(post);
            if (!rec.useWallCutaway) {
              const cap = new THREE.Mesh(this.unitBox, cornerSkirtMat);
              cap.scale.set(cw + 0.018, 0.052, cw + 0.018);
              cap.position.set(cx, rec.lvY + rec.th - 0.025, cz);
              targetGrp.add(cap);
            }
          }
        }
      }
    }

    // 5. Toàn bộ Thiết bị / Đồ đạc / Cầu thang / Cửa trên từng Tầng
    this._lineZonesCache = buildLineZonesIndex(fac.floorMarkings || [], fac.parts || []);
    this._stackBadgeMeta = this._buildStackBadgeMeta(fac.parts || []);
    const chairsByLevel = new Map();
    for (const cp of fac.parts || []) {
      if (cp && isChairPart(cp)) {
        const clv = cp.levelId || 'lv-1';
        let arr = chairsByLevel.get(clv);
        if (!arr) { arr = []; chairsByLevel.set(clv, arr); }
        arr.push(cp);
      }
    }
    this._chairsByLevel = chairsByLevel;
    for (const part of fac.parts) {
      if (!this.store.isLayerVisible(part.layer)) continue;
      const zone = fac.zones?.find?.(z => z.id === part.zoneId);
      if (zone && zone.visible === false) continue;
      const line = fac.lines?.find?.(l => l.id === part.lineId);
      if (line && line.visible === false) continue;

      const st = hasIsolate ? this.store.getPartDisplayState(part) : 'full';
      if (hasIsolate && st === 'hidden') {
        if (isElevatorPart(part) && part.id !== '__ghost__') {
          this._buildElevatorUpperPortal3D(part, false);
        } else if (isTrashChutePart(part) && part.id !== '__ghost__') {
          this._buildTrashChuteUpperPortals3D(part, false);
        }
        continue;
      }
      const pLvId = part.levelId || 'lv-1';
      const pInteractive = this.store.isPartInteractive
        ? this.store.isPartInteractive(part)
        : (this.store.isLevelInteractive ? this.store.isLevelInteractive(pLvId) : (st === 'full'));
      const isSel = pInteractive && this.store.selectedIds.has(part.id);
      const grp = this._createProceduralPart3D(part, st, isSel, hasIsolate ? pInteractive : true);
      const pWsId = (part.id !== '__ghost__' && this.store.resolveWorkshopIdForPoint)
        ? this.store.resolveWorkshopIdForPoint(pLvId, part.x, part.y)
        : null;
      this._getOrCreateWorkshopGroup(pLvId, pWsId).add(grp);
      if (isElevatorPart(part) && part.id !== '__ghost__') {
        this._buildElevatorUpperPortal3D(part, isSel);
      } else if (isTrashChutePart(part) && part.id !== '__ghost__') {
        this._buildTrashChuteUpperPortals3D(part, isSel);
      }
    }

    this._lastVisBuildSig = this._computeNonSpatialVisSig();
    this._lastShadowCullSig = '';
    this._renderedSelPartIds = new Set(this.store.selectedIds || []);
    this._renderedSelSlabId = this.store.selectedSlabId || null;
    this._renderedSelMarkingId = this.store.selectedMarkingId || null;
    this._renderedSelPathId = this.store.selectedPathId || null;

    // 5a. Gom InstancedMesh tĩnh theo từng Xưởng/Tầng cho thiết bị đứng yên, bóng tiếp xúc sàn & chi tiết kiến trúc lặp lại
    this.rootGroup.updateMatrixWorld(true);
    this._batchWorkshopStaticMeshes();

    // 5a2. Dựng lại lớp phủ Nền Bản Vẽ 2D theo tầng (tách biệt hoàn toàn khỏi batch tĩnh & pickables)
    this._rebuildBlueprintUnderlays({ retained });

    // 5b & 5c. Lớp phủ 3D Tách lớp & Đồng bộ vị trí/độ mờ không gian mượt 60 FPS
    this._rebuildFloorPickerOverlay();
    const keepPickerAnimated = Boolean(this._spatialRaf || (this.store.floorPickerOpen && this._spatialLvState?.size > 0));
    this.syncSpatialVisualState({ immediate: !keepPickerAnimated });
    this._syncMultiFloorShadowCasters();

    // 6. Lớp phủ Cổng nối & Dẫn hướng xe nâng + Căn khung bóng đổ mềm Studio
    this.rootGroup.updateMatrixWorld(true);
    this._updateClearanceAndPortOverlays();
    this._updateVehicleRouteOverlays();
    this._fitShadowCameraToFactory();
    this._rebuildCleanroomCeiling();
    this._applyFloatingLabelsVisibility();
    this._onSceneRebuilt?.();
    this._scheduleFloorPickerIdleWarmup();
  }

  _isDynamicWholeBodyPart(part) {
    if (!part) return true;
    const aid = String(part.assetId || '');
    if (part.groupId === 7 || part.shape === 'operator' || aid.startsWith('OPR_')) return true;
    if (part.groupId === 2 || part.shape === 'forklift' || part.shape === 'agv' || aid.startsWith('VEH_') || isMultiPurposeOpPart(part)) return true;
    if (isElevatorPart(part) || isTrashChutePart(part) || isCrowdGroupPart(part) || isWaypointPinPart(part)) return true;
    if (isContainerCapablePart(part) || isPalletLikePart(part) || aid.startsWith('CNT_')) return true;
    return false;
  }

  _syncEntryBatchedSlotsVisible(entry, vis) {
    const slots = entry?._batchedStaticSlots;
    if (!slots?.length || !this.THREE) return;
    if (!this._zeroScaleMat4) {
      this._zeroScaleMat4 = new this.THREE.Matrix4().makeScale(0, 0, 0);
    }
    const wantVis = Boolean(vis);
    if (entry._batchedSlotsLastVis === wantVis) return;
    entry._batchedSlotsLastVis = wantVis;
    const delta = wantVis ? 1 : -1;
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!slot?.inst) continue;
      slot.inst.setMatrixAt(slot.index, wantVis ? slot.origMat : this._zeroScaleMat4);
      slot.inst.instanceMatrix.needsUpdate = true;
      if (typeof slot.inst.userData?._activeSlotCount === 'number') {
        slot.inst.userData._activeSlotCount = Math.max(0, slot.inst.userData._activeSlotCount + delta);
        slot.inst.visible = slot.inst.userData._activeSlotCount > 0;
      }
    }
  }

  _installBatchedGroupVisHook(entry) {
    const grp = entry?.group;
    if (!grp || grp._hasBatchedVisHook) return;
    let rawVis = Boolean(grp.visible);
    grp._hasBatchedVisHook = true;
    Object.defineProperty(grp, 'visible', {
      configurable: true,
      enumerable: true,
      get() {
        return rawVis;
      },
      set: (val) => {
        const next = Boolean(val);
        if (rawVis !== next) {
          rawVis = next;
          this._syncEntryBatchedSlotsVisible(entry, next);
        }
      }
    });
  }

  _hideBatchedStaticSlots(entry) {
    if (!entry?._batchedStaticSlots?.length) return;
    this._syncEntryBatchedSlotsVisible(entry, false);
    entry._batchedStaticSlots = null;
  }

  _batchWorkshopStaticMeshes() {
    const THREE = this.THREE;
    if (!THREE || this.mode !== 'three' || !this.rootGroup) return;
    if (this._spotlightLineKey || this.store?.isolateTarget || this._presentationActive) return;

    const pickableSet = new Set();
    const addList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i]) pickableSet.add(arr[i]);
      }
    };
    addList(this.pickables);
    addList(this.slabPickables);
    addList(this.markingPickables);
    addList(this.aislePickables);
    addList(this.wallPickables);
    addList(this.structHandlePickables);
    addList(this.railDevicePickables);
    addList(this.convEndHandlePickables);
    addList(this.chuteNodePickables);
    addList(this.routePickables);
    addList(this.floorPickerPickables);

    const allPartRoots = new Map();
    const eligiblePartRoots = new Map();
    const selSet = this.store?.selectedIds || new Set();

    const addProtectedSubtree = (node, outSet) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) addProtectedSubtree(node[i], outSet);
        return;
      }
      if (node.isObject3D) {
        outSet.add(node);
        node.traverse?.(sub => outSet.add(sub));
      }
    };

    for (const [pid, entry] of this.partGroups.entries()) {
      if (!entry?.group) continue;
      allPartRoots.set(entry.group, entry);
      const part = entry.part;
      if (!part || pid === '__ghost__' || selSet.has(pid) || this._isDynamicWholeBodyPart(part)) {
        continue;
      }
      const protectedNodes = new Set();
      if (entry.movableNodes) {
        for (const [mKey, val] of Object.entries(entry.movableNodes)) {
          if (mKey === 'roller_group' && !val?.userData?.localAxlePivot) continue;
          addProtectedSubtree(val, protectedNodes);
        }
      }
      eligiblePartRoots.set(entry.group, { entry, protectedNodes });
    }

    const geoIds = new WeakMap();
    const matIds = new WeakMap();
    let nextGeoId = 1;
    let nextMatId = 1;
    const getGeoId = (g) => {
      let id = geoIds.get(g);
      if (!id) { id = nextGeoId++; geoIds.set(g, id); }
      return id;
    };
    const getMatId = (m) => {
      let id = matIds.get(m);
      if (!id) { id = nextMatId++; matIds.set(m, id); }
      return id;
    };

    const candidateDisposeGeos = new Set();
    const invHost = new THREE.Matrix4();
    const tmpRel = new THREE.Matrix4();

    const batchContainer = (hostGrp, stopAtWorkshopSubgroups) => {
      if (!hostGrp || hostGrp.visible === false) return;
      invHost.copy(hostGrp.matrixWorld).invert();
      const buckets = new Map();

      const walk = (node, activePartInfo) => {
        if (!node || node.visible === false) return;
        if (
          node === this.floorPickerGroup ||
          node === this.upperAnchorGroup ||
          node === this.snapAnchorRingGroup ||
          node.userData?.isBlueprintUnderlay ||
          node.userData?.isElevatorPortal ||
          node.userData?.isChutePortal
        ) {
          return;
        }
        if (node !== hostGrp && stopAtWorkshopSubgroups && node.userData?.workshopId) {
          return;
        }
        let partInfo = activePartInfo;
        if (allPartRoots.has(node)) {
          partInfo = eligiblePartRoots.get(node) || null;
          if (!partInfo) return;
        }
        if (partInfo && partInfo.protectedNodes.has(node)) {
          return;
        }
        if (
          node.userData?.isPickProxy ||
          node.userData?.isRoofPlaque ||
          node.userData?.isWorkshopRoofCap ||
          node.userData?.isFloorStencil ||
          node.userData?.railDevice ||
          node.userData?.isMountedAcc ||
          node.userData?.convEndHandle ||
          node.userData?.chuteNodeHandle ||
          node.userData?.isChuteShell ||
          node.userData?.isFloatingLabel
        ) {
          return;
        }

        if (
          node.isMesh &&
          !node.isInstancedMesh &&
          !node.isSkinnedMesh &&
          node.geometry &&
          node.material &&
          !Array.isArray(node.material) &&
          node.material.visible !== false &&
          !pickableSet.has(node)
        ) {
          tmpRel.multiplyMatrices(invHost, node.matrixWorld);
          if (tmpRel.determinant() > 1e-8) {
            const cast = Boolean(node.castShadow);
            const recv = Boolean(node.receiveShadow);
            const ro = Number(node.renderOrder || 0);
            const bKey = `${getGeoId(node.geometry)}|${getMatId(node.material)}|${cast ? 1 : 0}|${recv ? 1 : 0}|${ro}`;
            let b = buckets.get(bKey);
            if (!b) {
              b = {
                geo: node.geometry,
                mat: node.material,
                cast,
                recv,
                renderOrder: ro,
                items: []
              };
              buckets.set(bKey, b);
            }
            b.items.push({
              mesh: node,
              relMat: tmpRel.clone(),
              entry: partInfo ? partInfo.entry : null
            });
          }
        }

        const chs = node.children;
        if (chs?.length) {
          for (let i = 0; i < chs.length; i++) {
            walk(chs[i], partInfo);
          }
        }
      };

      walk(hostGrp, null);

      for (const b of buckets.values()) {
        if (b.items.length < 2) continue;
        const count = b.items.length;
        const inst = new THREE.InstancedMesh(b.geo, b.mat, count);
        inst.castShadow = b.cast;
        inst.receiveShadow = b.recv;
        inst.renderOrder = b.renderOrder;
        inst.userData = {
          _isWorkshopStaticBatch: true,
          _canCastShadow: b.cast,
          _activeSlotCount: count,
          levelId: hostGrp.userData?.levelId || 'lv-1'
        };
        for (let i = 0; i < count; i++) {
          const it = b.items[i];
          inst.setMatrixAt(i, it.relMat);
          if (it.mesh.geometry && !it.mesh.geometry.userData?._sharedCached) {
            candidateDisposeGeos.add(it.mesh.geometry);
          }
          it.mesh.parent?.remove(it.mesh);
          if (it.entry) {
            if (!it.entry._batchedStaticSlots) {
              it.entry._batchedStaticSlots = [];
              it.entry._batchedSlotsLastVis = true;
              this._installBatchedGroupVisHook(it.entry);
            }
            it.entry._batchedStaticSlots.push({ inst, index: i, origMat: it.relMat });
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere?.();
        inst.updateMatrix();
        inst.matrixAutoUpdate = false;
        hostGrp.add(inst);
      }
    };

    if (this.workshopLayerGroups?.size) {
      for (const wsGrp of this.workshopLayerGroups.values()) {
        batchContainer(wsGrp, false);
      }
    }
    if (this.levelLayerGroups?.size) {
      for (const lvGrp of this.levelLayerGroups.values()) {
        batchContainer(lvGrp, true);
      }
    }

    if (candidateDisposeGeos.size > 0) {
      const stillUsed = new Set();
      this.rootGroup.traverse(obj => {
        if (obj.geometry) stillUsed.add(obj.geometry);
      });
      for (const geo of candidateDisposeGeos) {
        if (
          geo &&
          !stillUsed.has(geo) &&
          !geo.userData?._sharedCached &&
          geo !== this.unitBox &&
          geo !== this.unitCyl &&
          geo !== this.unitPlane
        ) {
          geo.dispose?.();
        }
      }
    }
  }

  _createProceduralPart3D(part, state, isSel, isInteractive = true) {
    const THREE = this.THREE;
    const g = new THREE.Group();
    const L = part.l * MM_TO_M;
    const W = part.w * MM_TO_M;
    const H = part.h * MM_TO_M;
    const lvElevMm = part.id === '__ghost__'
      ? 0
      : (this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(part.levelId || 'lv-1') : this.store.getLevelElevationMm(part.levelId || 'lv-1'));
    const baseZ = (lvElevMm + (part.z || 0)) * MM_TO_M;
    const canPick = state === 'full' && Boolean(isInteractive) && part.id !== '__ghost__';
    const aidPick = String(part.assetId || '');
    const isHollowPickPart = aidPick.startsWith('STR_')
      || aidPick === 'FAC_OFFICE_BOOTH_01'
      || aidPick === 'STN_ESD_TABLE_01'
      || aidPick === 'CNT_PALLET_CAGE_01'
      || part.moduleId === 'material_shelf_rack'
      || part.shape === 'rack'
      || part.shape === 'shelf'
      || part.shape === 'cart'
      || isElevatorPart(part);
    const targetPickables = (canPick && isHollowPickPart) ? this.pickables : null;

    g.position.set(part.x * MM_TO_M, baseZ, part.y * MM_TO_M);
    g.rotation.y = -degToRad(part.rotDeg || 0);
    g.userData.partId = part.id;

    const addBox = (sx, sy, sz, px, py, pz, hex, op = null) => {
      const m = new THREE.Mesh(this.unitBox, this._getMat(hex, state, isSel, op));
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.castShadow = state === 'full' && (op === null || op > 0.72);
      m.receiveShadow = state === 'full';
      m.userData.partId = part.id;
      g.add(m);
      if (canPick) this.pickables.push(m);
      return m;
    };

    const addCyl = (rad, h, px, py, pz, hex) => {
      const m = new THREE.Mesh(this.unitCyl, this._getMat(hex, state, isSel));
      m.scale.set(rad * 2, h, rad * 2);
      m.position.set(px, py, pz);
      m.castShadow = state === 'full';
      m.receiveShadow = state === 'full';
      m.userData.partId = part.id;
      g.add(m);
      if (canPick) this.pickables.push(m);
      return m;
    };

    const isStructRef = part.lineId === 'line-struct' || part.shape === 'column' || isStairPart(part) || isTrashChutePart(part);
    if (state === 'ghost' && !isStructRef) {
      // Kính mờ X-Ray 20% kiến trúc: khối phác thảo sạch kèm nét viền mảnh giúp căn trục mà không tốn GPU và không nhận click
      addBox(L, H, W, 0, H * 0.5, 0, '#64748b');
      const xrWireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(L, H, W));
      const xrWireMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.24 });
      const xrWire = new THREE.LineSegments(xrWireGeo, xrWireMat);
      xrWire.position.set(0, H * 0.5, 0);
      g.add(xrWire);
      if (part.id !== '__ghost__') {
        this.partGroups.set(part.id, { group: g, movableNodes: {}, part });
      }
      return g;
    }

    // Nếu là Khối dụng cụ rời chi tiết cao (Parametric Module hoặc Băng tải co giãn đoạn giữa)
    // Kiểm tra trước meshUrl/libDef.model để các mẫu đã ghép phụ kiện hoặc CNV_BELT_1M_01 vẫn co giãn L/W được!
    const styleGlbSpec = part.id !== '__ghost__' ? this._resolveBodyStyleGlb(part) : null;
    const paramMod = getParametricModuleForPart(part) ||
      ((part.shape === 'conveyor' || part.assetId === 'CNV_JIG_RETURN_01') ? BELT_CONVEYOR_1M_MODULE : null);
    if (paramMod && styleGlbSpec) {
      const targetH = styleGlbSpec.mode === 'top_track'
        ? Math.min(H, 0.14)
        : Math.max(0.25, H * (styleGlbSpec.heightMult || 1.0));
      const styleRes = this.modelCache.instantiateFromUrl(
        THREE,
        styleGlbSpec.key,
        styleGlbSpec.url,
        { x: L, y: targetH, z: W },
        part.id,
        isSel,
        targetPickables,
        () => this._scheduleGlbReadyRebuild(),
        []
      );
      if (styleRes) {
        if (styleGlbSpec.mode === 'top_track') {
          styleRes.object.position.y = Math.max(0, H - targetH);
        }
        g.add(styleRes.object);
        const effH = Math.max(0.25, H, targetH);
        if (canPick && !isHollowPickPart) {
          this._attachPartPickProxy(THREE, g, L, effH, W, part);
        }
        if (isStraightConveyorPart(part)) {
          const accGrp = buildConveyorAccessoriesStandalone(THREE, part);
          mergeConveyorStaticMeshes(THREE, accGrp);
          accGrp.traverse(obj => {
            if (obj.name === 'end_sensor_led') {
              if (obj.material) {
                obj.material = obj.material.clone();
                obj.material.userData = { ...(obj.material.userData || {}), _sharedCached: false };
              }
              styleRes.movableNodes.end_sensor_led = obj;
            }
            if (obj.name === 'end_sensor_beam') styleRes.movableNodes.end_sensor_beam = obj;
            if (obj.name && obj.name.startsWith('rail_dev_led_')) {
              styleRes.movableNodes[obj.name] = obj;
            }
            if (obj.isMesh) {
              const isAuxShadow = obj.material?.depthWrite === false || obj.name === 'end_sensor_beam' || obj.name?.startsWith('rail_dev_beam_') || obj.name?.startsWith('rail_dev_hit_');
              obj.castShadow = !isAuxShadow;
              obj.receiveShadow = !isAuxShadow;
              obj.userData.partId = part.id;
              if (canPick && obj.userData?.railDevice) {
                this.railDevicePickables.push(obj);
              }
            }
          });
          g.add(accGrp);
        }
        this._attachContactShadow(THREE, g, L, W, part);
        this._attachAutoRiserPillars(THREE, g, L, W, part, state);
        this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, effH, styleRes.object, state);
        this.partGroups.set(part.id, { group: g, movableNodes: styleRes.movableNodes || {}, part });
        if (
          isSel &&
          state === 'full' &&
          this.store.selectedIds.size === 1 &&
          isStraightConveyorPart(part) &&
          part.assetId !== 'CNV_BALL_TRANSFER_01' &&
          part.assetId !== 'CNV_GATE_PASS_01' &&
          part.assetId !== 'CNV_TRANSFER_T_01'
        ) {
          this._attachConveyorEndHandles(THREE, g, part, L, H);
        }
        return g;
      }
    }
    if (paramMod) {
      const built = paramMod.build3D(THREE, part);
      const movableNodes = {};
      built.traverse(obj => {
        if (obj.name === 'roller_group') movableNodes.roller_group = obj;
        if (obj.name === 'belt_pitch_marks') movableNodes.belt_pitch_marks = obj;
        if (obj.name === 'end_sensor_led') {
          if (obj.material) {
            obj.material = obj.material.clone();
            obj.material.userData = { ...(obj.material.userData || {}), _sharedCached: false };
          }
          movableNodes.end_sensor_led = obj;
        }
        if (obj.name === 'end_sensor_beam') movableNodes.end_sensor_beam = obj;
        if (obj.name && obj.name.startsWith('rail_dev_led_')) {
          movableNodes[obj.name] = obj;
        }
        if (obj.name && obj.name.startsWith('andon_')) {
          if (!movableNodes.andonNodes) movableNodes.andonNodes = [];
          movableNodes.andonNodes.push(obj);
        }
        if (obj.name && obj.name.startsWith('pth_cooling_fan_')) {
          if (!movableNodes.pthCoolingFans) movableNodes.pthCoolingFans = [];
          movableNodes.pthCoolingFans.push(obj);
        }
        if (obj.isMesh) {
          const isAuxShadow = obj.material?.depthWrite === false
            || obj.parent?.name === 'belt_pitch_marks'
            || obj.name === 'end_sensor_beam'
            || obj.name?.startsWith('rail_dev_beam_')
            || obj.name?.startsWith('rail_dev_hit_')
            || obj.name?.startsWith('led_wash_')
            || obj.name?.startsWith('andon_');
          const maxSc = Math.max(Math.abs(obj.scale?.x || 1), Math.abs(obj.scale?.y || 1), Math.abs(obj.scale?.z || 1));
          const isSmallAcc = maxSc < 0.16 && obj.geometry === this.unitBox;
          obj.castShadow = !isAuxShadow && !isSmallAcc;
          obj.receiveShadow = !isAuxShadow;
          obj.userData.partId = part.id;
          if (canPick) {
            if (obj.userData?.railDevice) {
              this.railDevicePickables.push(obj);
            } else if (isHollowPickPart) {
              this.pickables.push(obj);
            }
          }
        }
      });
      g.add(built);
      const slopeM = isStraightConveyorPart(part) ? getConveyorSlopeMetrics(part) : null;
      const effH = slopeM ? Math.max(0.25, H, slopeM.maxHM) : Math.max(0.25, H);
      if (canPick && !isHollowPickPart) {
        this._attachPartPickProxy(THREE, g, L, effH, W, part);
      }
      this._attachContactShadow(THREE, g, L, W, part);
      this._attachAutoRiserPillars(THREE, g, L, W, part, state);
      this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, effH, built, state);
      if (part.id !== '__ghost__') this.partGroups.set(part.id, { group: g, movableNodes, part });
      if (isSel && part.id !== '__ghost__') {
        const bb = new THREE.Box3().setFromObject(built);
        const sz = new THREE.Vector3();
        const ctr = new THREE.Vector3();
        bb.getSize(sz);
        bb.getCenter(ctr);
        const wireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(sz.x + 0.04, sz.y + 0.04, sz.z + 0.04));
        const wire = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
        wire.position.copy(ctr);
        g.add(wire);
        if (
          state === 'full' &&
          this.store.selectedIds.size === 1 &&
          isStraightConveyorPart(part) &&
          part.assetId !== 'CNV_BALL_TRANSFER_01' &&
          part.assetId !== 'CNV_GATE_PASS_01' &&
          part.assetId !== 'CNV_TRANSFER_T_01'
        ) {
          this._attachConveyorEndHandles(THREE, g, part, L, H);
        }
      }
      return g;
    }

    // Asset Contract .glb chuẩn SI (Placeholder-First nếu đang tải) — giữ nguyên idb://glb/ & blob:, chuẩn hóa relative './' cho GitHub Pages
    const contractMeshUrl = part.meshUrl || part.contract?.mesh_url;
    if (contractMeshUrl && part.id !== '__ghost__') {
      const cleanUrl = (
        contractMeshUrl.startsWith('./') ||
        contractMeshUrl.startsWith('idb://') ||
        contractMeshUrl.startsWith('blob:') ||
        contractMeshUrl.startsWith('data:') ||
        contractMeshUrl.startsWith('http://') ||
        contractMeshUrl.startsWith('https://')
      )
        ? contractMeshUrl
        : (contractMeshUrl.startsWith('/') && !contractMeshUrl.startsWith('//'))
          ? `.${contractMeshUrl}`
          : `./${contractMeshUrl}`;
      const isOpDualPose = !isCrowdGroupPart(part) && !isMultiPurposeOpPart(part) && (part.groupId === 7 || part.shape === 'operator' || String(part.assetId || '').startsWith('OPR_'));
      if (isOpDualPose) {
        const isSeatedInit = Boolean(part.seated || part.seatPartId || part.assetId === 'OPR_OPERATOR_SEATED_01');
        // Chỉ khởi tạo thêm mô hình Ngồi (OPR_OPERATOR_SEATED_01) khi công nhân có ghế ESD đi kèm, cắt giảm 50% đa giác & RAM nhân sự cho toàn bộ OP đứng!
        const pLv = part.levelId || 'lv-1';
        const lvChairs = this._chairsByLevel
          ? (this._chairsByLevel.get(pLv) || [])
          : (this.store?.factory?.parts || []).filter(cp => cp && isChairPart(cp) && (cp.levelId || 'lv-1') === pLv);
        const needsSeatedPose = isSeatedInit || lvChairs.some(cp =>
          Math.hypot((cp.x || 0) - (part.x || 0), (cp.y || 0) - (part.y || 0)) <= 1650
        );
        const standingUrl = part.assetId === 'OPR_OPERATOR_SEATED_01' ? './assets/glb/OPR_OPERATOR_01.glb' : cleanUrl;
        const seatedUrl = './assets/glb/OPR_OPERATOR_SEATED_01.glb';
        const standingMovList = Array.from(new Set([
          ...(part.movableNodes || []),
          'op_torso', 'op_head', 'op_arm_left', 'op_arm_right', 'op_leg_left', 'op_leg_right'
        ]));
        const standingRes = this.modelCache.instantiateFromUrl(
          THREE,
          part.assetId === 'OPR_OPERATOR_SEATED_01' ? 'OPR_OPERATOR_01' : (part.assetId || standingUrl),
          standingUrl,
          { x: 0.56, y: 1.68, z: 0.44 },
          part.id,
          isSel,
          null,
          () => this._scheduleGlbReadyRebuild(),
          standingMovList
        );
        const seatedRes = needsSeatedPose
          ? this.modelCache.instantiateFromUrl(
              THREE,
              'OPR_OPERATOR_SEATED_01',
              seatedUrl,
              { x: 0.53, y: 1.34, z: 0.57 },
              part.id,
              isSel,
              null,
              () => this._scheduleGlbReadyRebuild(),
              ['op_torso', 'op_head', 'op_arm_left', 'op_arm_right']
            )
          : null;
        const primaryRes = isSeatedInit ? (seatedRes || standingRes) : (standingRes || seatedRes);
        if (primaryRes) {
          const esdTex = getStudioPbrTextures(THREE).esdCoatBlueMap;
          const applyEsdFabric = (poseObj) => {
            if (!poseObj || !esdTex) return;
            poseObj.traverse(o => {
              if (!o.isMesh || !o.material) return;
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for (const m of mats) {
                if (!m || !m.color || m.map) continue;
                const hsl = {};
                m.color.getHSL(hsl);
                if (hsl.h >= 0.50 && hsl.h <= 0.67 && hsl.s >= 0.25 && hsl.l >= 0.30 && hsl.l <= 0.78) {
                  m.map = esdTex;
                  m.roughness = 0.68;
                  m.needsUpdate = true;
                }
              }
            });
          };
          if (part.assetId !== 'OPR_ENGINEER_QC_01') {
            applyEsdFabric(standingRes?.object);
            applyEsdFabric(seatedRes?.object);
          }
          if (seatedRes) {
            seatedRes.object.position.z = 0.08;
            seatedRes.object.visible = isSeatedInit;
            g.add(seatedRes.object);
          }
          if (standingRes) {
            standingRes.object.visible = !isSeatedInit || !seatedRes;
            g.add(standingRes.object);
          }
          if (canPick) {
            this._attachPartPickProxy(THREE, g, 0.58, (isSeatedInit && seatedRes) ? 1.36 : 1.70, 0.52, part);
          }
          this._attachContactShadow(THREE, g, L, W, part);
          const badgeH = (isSeatedInit && seatedRes) ? 1.34 : H;
          this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, badgeH, primaryRes.object, state);
          this.partGroups.set(part.id, {
            group: g,
            movableNodes: primaryRes.movableNodes,
            standingPose: standingRes?.object || null,
            seatedPose: seatedRes?.object || null,
            standingMovables: standingRes?.movableNodes || {},
            seatedMovables: seatedRes?.movableNodes || {},
            part
          });
          return g;
        }
      }
      const effCacheKey = styleGlbSpec ? styleGlbSpec.key : (part.assetId || cleanUrl);
      const effMeshUrl = styleGlbSpec ? styleGlbSpec.url : cleanUrl;
      const effTargetH = styleGlbSpec
        ? (styleGlbSpec.mode === 'top_track'
            ? Math.min(H, 0.14)
            : (styleGlbSpec.fixedHeightM > 0
                ? styleGlbSpec.fixedHeightM
                : Math.max(0.25, H * (styleGlbSpec.heightMult || 1.0))))
        : H;
      const realRes = this.modelCache.instantiateFromUrl(
        THREE,
        effCacheKey,
        effMeshUrl,
        { x: L, y: effTargetH, z: W },
        part.id,
        isSel,
        targetPickables,
        () => this._scheduleGlbReadyRebuild(),
        part.movableNodes || []
      );
      if (realRes) {
        if (styleGlbSpec && styleGlbSpec.mode === 'top_track') {
          realRes.object.position.y = Math.max(0, H - effTargetH);
        }
        g.add(realRes.object);
        if (canPick && !isHollowPickPart) {
          this._attachPartPickProxy(THREE, g, L, Math.max(H, effTargetH), W, part);
        }
        // Gắn trọn bộ phụ kiện băng tải thẳng (Thái bản, Rãnh 10cm, Thanh treo SOP/Đèn/Vít/Hộp ESD, Cảm biến, Nút START trượt) cho băng tải thẳng dạng GLB (VD: Con lăn CNV_ROLLER_2M_01)!
        if (isStraightConveyorPart(part)) {
          const accGrp = buildConveyorAccessoriesStandalone(THREE, part);
          mergeConveyorStaticMeshes(THREE, accGrp);
          accGrp.traverse(obj => {
            if (obj.name === 'end_sensor_led') {
              if (obj.material) {
                obj.material = obj.material.clone();
                obj.material.userData = { ...(obj.material.userData || {}), _sharedCached: false };
              }
              realRes.movableNodes.end_sensor_led = obj;
            }
            if (obj.name === 'end_sensor_beam') realRes.movableNodes.end_sensor_beam = obj;
            if (obj.name && obj.name.startsWith('rail_dev_led_')) {
              realRes.movableNodes[obj.name] = obj;
            }
            if (obj.isMesh) {
              const isAuxShadow = obj.material?.depthWrite === false || obj.name === 'end_sensor_beam' || obj.name?.startsWith('rail_dev_beam_') || obj.name?.startsWith('rail_dev_hit_');
              obj.castShadow = !isAuxShadow;
              obj.receiveShadow = !isAuxShadow;
              obj.userData.partId = part.id;
              if (canPick && obj.userData?.railDevice) {
                this.railDevicePickables.push(obj);
              }
            }
          });
          g.add(accGrp);
          if (isSel && canPick && this.store.selectedIds.size === 1) {
            this._attachConveyorEndHandles(THREE, g, part, L, H);
          }
        }
        const supportsGlueTanks = Boolean(
          part.assetId === 'MCH_GLUE_SEMI_DUAL_01' ||
          part.assetId === 'MCH_GLUE_SEMI_SINGLE_01' ||
          part.traits?.supports_glue_tank_acc ||
          part.contract?.traits?.supports_glue_tank_acc
        );
        if (supportsGlueTanks && part.glueTankOn) {
          const tankGrp = this._buildGlueTankRack3D(THREE, part, L, W);
          tankGrp.traverse(obj => {
            if (obj.isMesh) {
              obj.userData.partId = part.id;
              obj.updateMatrix();
              obj.matrixAutoUpdate = false;
            }
          });
          g.add(tankGrp);
        }
        const supportsSmtFeeders = Boolean(
          part.assetId === 'MCH_PICK_PLACE_01' ||
          part.traits?.supports_smt_feeder_acc ||
          part.contract?.traits?.supports_smt_feeder_acc
        );
        if (supportsSmtFeeders && (part.smtFeederFront || part.smtFeederRear)) {
          const feederGrp = this._buildSmtFeederBank3D(THREE, part, L, W);
          feederGrp.traverse(obj => {
            if (obj.isMesh) {
              obj.userData.partId = part.id;
              obj.updateMatrix();
              obj.matrixAutoUpdate = false;
            }
          });
          g.add(feederGrp);
        }
        if (isMultiPurposeOpPart(part)) {
          const esdTex = getStudioPbrTextures(THREE).esdCoatBlueMap;
          if (esdTex) {
            realRes.object.traverse(o => {
              if (!o.isMesh || !o.material) return;
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for (const m of mats) {
                if (!m || !m.color || m.map) continue;
                const hsl = {};
                m.color.getHSL(hsl);
                if (hsl.h >= 0.50 && hsl.h <= 0.67 && hsl.s >= 0.25 && hsl.l >= 0.30 && hsl.l <= 0.78) {
                  m.map = esdTex;
                  m.roughness = 0.68;
                  m.needsUpdate = true;
                }
              }
            });
          }
        }
        if (isWaypointPinPart(part)) {
          g.add(this._buildWaypointPinRadiusZone3D(THREE, part, isSel));
        }
        this._attachContactShadow(THREE, g, L, W, part);
        this._attachAutoRiserPillars(THREE, g, L, W, part, state);
        this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, Math.max(H, effTargetH), realRes.object, state);
        this.partGroups.set(part.id, { group: g, movableNodes: realRes.movableNodes, part });
        return g;
      }
      // Placeholder-First khi đang tải hoặc chưa có .glb
      addBox(L, H, W, 0, H * 0.5, 0, part.placeholder?.color || part.color || '#4A90E2', 0.72);
      addBox(Math.min(0.24, L * 0.35), 0.04, 0.06, 0, H * 0.12, W * 0.5 + 0.01, '#fbbf24');
      this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, H, g, state);
      this.partGroups.set(part.id, { group: g, movableNodes: {}, part });
      return g;
    }

    // Nếu Part thuộc Thư viện mở (có model.glb thật từ STEP/DXF/GLB) -> gắn model thật!
    const libDef = part.libId ? this.store.libraryById?.[part.libId] : null;
    if (libDef && libDef.model && part.id !== '__ghost__') {
      const realInst = this.modelCache.instantiate(
        THREE,
        libDef,
        part,
        isSel,
        targetPickables,
        () => this._scheduleGlbReadyRebuild()
      );
      if (realInst) {
        g.add(realInst);
        this._attachAutoRiserPillars(THREE, g, L, W, part, state);
        this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, H, realInst, state);
        this.partGroups.set(part.id, { group: g, movableNodes: {}, part });
        return g;
      }
    }

    const col = part.color || '#0ea5e9';

    if (part.shape === 'conveyor') {
      // Khung mặt băng tải + thành dẫn hướng + các cặp chân đỡ
      const bedH = Math.min(0.16, H * 0.22);
      addBox(L, bedH, W * 0.86, 0, H - bedH * 0.5, 0, '#1e293b'); // Mặt băng PVC đen xám
      addBox(L, bedH * 1.25, 0.06, 0, H - bedH * 0.4, -W * 0.47, col); // Thành bên trái
      addBox(L, bedH * 1.25, 0.06, 0, H - bedH * 0.4,  W * 0.47, col); // Thành bên phải
      const legStep = Math.max(1.5, L / Math.max(1, Math.round(L / 2.2)));
      for (let lx = -L * 0.5 + 0.35; lx <= L * 0.5 - 0.25; lx += legStep) {
        addBox(0.07, H - bedH, 0.07, lx, (H - bedH) * 0.5, -W * 0.4, '#64748b');
        addBox(0.07, H - bedH, 0.07, lx, (H - bedH) * 0.5,  W * 0.4, '#64748b');
      }
    } else if (part.shape === 'workstation') {
      // Mặt bàn thao tác + 4 chân nhôm định hình + Khung giá treo đèn/SOP + Mô hình Công nhân đứng trạm
      addBox(L, 0.06, W, 0, 0.82, 0, col);
      for (const sx of [-L * 0.45, L * 0.45]) {
        for (const sz of [-W * 0.43, W * 0.43]) {
          addBox(0.05, 0.80, 0.05, sx, 0.40, sz, '#94a3b8');
        }
      }
      if (H > 1.2) {
        addBox(0.05, H - 0.82, 0.05, -L * 0.44, 0.82 + (H - 0.82) * 0.5, W * 0.38, '#94a3b8');
        addBox(0.05, H - 0.82, 0.05,  L * 0.44, 0.82 + (H - 0.82) * 0.5, W * 0.38, '#94a3b8');
        addBox(L * 0.92, 0.06, 0.18, 0, H - 0.04, W * 0.32, '#e2e8f0'); // Máng đèn LED
      }
      if (part.workers > 0) {
        // Hình người công nhân đứng thao tác (Áo bảo hộ xanh + Mũ trắng)
        addCyl(0.18, 1.15, 0, 0.58, -W * 0.5 - 0.32, '#2563eb');
        addCyl(0.13, 0.26, 0, 1.32, -W * 0.5 - 0.32, '#f8fafc');
      }
    } else if (part.shape === 'robot') {
      // Hàng rào an toàn màu vàng + Bệ máy + Cánh tay Robot 6 bậc màu cam/đỏ
      addBox(L, 0.08, W, 0, 0.04, 0, '#334155');
      // 4 trụ hàng rào bảo vệ
      for (const sx of [-L * 0.48, L * 0.48]) {
        for (const sz of [-W * 0.48, W * 0.48]) {
          addBox(0.07, 1.5, 0.07, sx, 0.75, sz, '#eab308');
        }
      }
      addBox(L, 1.3, 0.04, 0, 0.75, -W * 0.48, '#eab308', 0.22);
      addBox(L, 1.3, 0.04, 0, 0.75,  W * 0.48, '#eab308', 0.22);
      // Cánh tay Robot ở trung tâm
      addCyl(0.32, 0.55, 0, 0.32, 0, '#475569');
      addBox(0.24, 0.95, 0.24, 0.12, 0.95, 0, col);
      addBox(0.85, 0.18, 0.18, 0.45, 1.45, 0, '#fb923c');
    } else if (part.shape === 'rack') {
      // Kệ kho Selective 3 tầng khung xanh + dầm cam + tấm sàn thép mỗi tầng để đặt Pallet/Thùng thực tế
      const levels = 3;
      for (const sx of [-L * 0.47, L * 0.47]) {
        for (const sz of [-W * 0.45, W * 0.45]) {
          addBox(0.09, H, 0.09, sx, H * 0.5, sz, '#3b82f6');
        }
      }
      for (let lv = 1; lv <= levels; lv++) {
        const ly = (H / levels) * lv - 0.45;
        addBox(L, 0.09, 0.07, 0, ly, -W * 0.45, '#f97316');
        addBox(L, 0.09, 0.07, 0, ly,  W * 0.45, '#f97316');
        addBox(L * 0.96, 0.03, W * 0.88, 0, ly + 0.03, 0, '#64748b');
      }
    } else if (part.shape === 'pallet') {
      addBox(L, 0.14, W, 0, 0.07, 0, '#92400e');
      addBox(L * 0.92, Math.max(0.15, H - 0.14), W * 0.92, 0, 0.14 + (H - 0.14) * 0.5, 0, col);
    } else if (part.shape === 'pallet_empty') {
      // Pallet nhựa / gỗ rỗng có khe càng nâng để xếp chồng nhiều lớp nhìn rõ từng tấm!
      addBox(L, H * 0.30, W, 0, H * 0.85, 0, col);
      for (const px of [-L * 0.42, 0, L * 0.42]) {
        addBox(L * 0.14, H * 0.70, W, px, H * 0.35, 0, col);
      }
    } else if (part.shape === 'tote') {
      // Thùng liệu nhựa KLT / Thùng Carton / Khay chứa Jig
      addBox(L * 0.96, H * 0.86, W * 0.96, 0, H * 0.43, 0, col);
      addBox(L, H * 0.14, W, 0, H * 0.93, 0, '#e2e8f0');
    } else if (part.shape === 'cart') {
      // Xe đẩy liệu / Xe đẩy Jig nhiều tầng có tay đẩy và 4 bánh xe công nghiệp
      for (const sx of [-L * 0.42, L * 0.42]) {
        for (const sz of [-W * 0.40, W * 0.40]) {
          addCyl(0.06, 0.08, sx, 0.06, sz, '#1e293b');
          addBox(0.04, H * 0.86, 0.04, sx, H * 0.48, sz, '#475569');
        }
      }
      if (H >= 1.10) {
        addBox(L * 0.94, 0.04, W * 0.92, 0, 0.16, 0, col);
        addBox(L * 0.94, 0.04, W * 0.92, 0, H * 0.50, 0, col);
        addBox(L * 0.94, 0.04, W * 0.92, 0, H * 0.84, 0, col);
      } else {
        addBox(L * 0.94, 0.04, W * 0.92, 0, 0.16, 0, col);
        addBox(L * 0.94, 0.04, W * 0.92, 0, H * 0.62, 0, col);
      }
      addBox(0.05, 0.28, W * 0.92, -L * 0.45, H * 0.92, 0, '#94a3b8');
    } else if (
      isStairPart(part) ||
      isRailingPart(part) ||
      isPartitionPart(part) ||
      isTrashChutePart(part) ||
      ['column', 'door', 'roller_door', 'window'].includes(part.shape)
    ) {
      const levelsArr = this.store?.factory?.levels || [];
      const omitUpperIntakes = isTrashChutePart(part) &&
        part.id !== '__ghost__' &&
        resolveTrashChuteSpan(part, levelsArr).intakeLevels.length > 0;
      const showChuteNodes = isTrashChutePart(part) &&
        part.id !== '__ghost__' &&
        isSel &&
        this.store?.selectedIds?.size === 1 &&
        Array.isArray(part.chutePath) &&
        part.chutePath.length >= 2;
      const archMesh = buildArchitecturalPartMesh(THREE, part, {
        state,
        isSel,
        canPick,
        pickables: this.pickables,
        levels: levelsArr,
        omitUpperIntakes,
        showChuteNodes,
        chuteNodePickables: this.chuteNodePickables,
        chuteXray: Boolean(part.chuteXray || this._activeChuteDropIds?.has(part.id)),
        getMat: (c, st, sel, op) => this._getMat(c, st, sel, op)
      });
      g.add(archMesh);
    } else if (part.shape === 'forklift') {
      // Xe nâng điện: Thân vàng + Khung cabin + Khung nâng & 2 càng nâng thép
      addBox(L * 0.65, 0.95, W, -L * 0.14, 0.55, 0, '#eab308');
      addBox(L * 0.48, 0.95, W * 0.88, -L * 0.12, 1.50, 0, '#334155', 0.35);
      addBox(0.10, H, W * 0.75, L * 0.22, H * 0.5, 0, '#1e293b'); // Khung mast
      addBox(L * 0.36, 0.05, 0.14, L * 0.36, 0.08, -W * 0.24, '#64748b'); // Càng trái
      addBox(L * 0.36, 0.05, 0.14, L * 0.36, 0.08,  W * 0.24, '#64748b'); // Càng phải
    } else if (part.shape === 'oven') {
      // Lò sấy hầm xuyên có cửa vòm vào/ra & ống thoát nhiệt trên nóc
      addBox(L, H * 0.88, W, 0, H * 0.48, 0, col);
      addCyl(0.28, 0.65, -L * 0.28, H * 0.88 + 0.3, 0, '#94a3b8');
      addCyl(0.28, 0.65,  L * 0.28, H * 0.88 + 0.3, 0, '#94a3b8');
    } else {
      // Máy sản xuất chuẩn: Thân máy + Ô cửa kính quan sát + Tháp đèn báo Andon xanh
      addBox(L, H, W, 0, H * 0.5, 0, col);
      if (L > 1.3 && H > 1.4) {
        addBox(L * 0.55, H * 0.38, 0.05, 0, H * 0.62, -W * 0.5 - 0.01, '#bae6fd', 0.55);
        addCyl(0.055, 0.32, L * 0.38, H + 0.16, -W * 0.35, '#22c55e'); // Đèn tháp Andon
      }
    }

    if (part.id !== '__ghost__') {
      this._attachContactShadow(THREE, g, L, W, part);
      this._attachAutoRiserPillars(THREE, g, L, W, part, state);
      this._attachPartBadgesOrRoofPlaque(THREE, g, part, L, W, H, g, state);
      this.partGroups.set(part.id, { group: g, movableNodes: {}, part });
    }
    return g;
  }

  _bindThreePicking() {
    let downX = 0, downY = 0;
    this.canvas.addEventListener('pointerdown', (e) => {
      downX = e.clientX;
      downY = e.clientY;
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      if (e.button !== 0 || this.store?.floorPickerOpen) return;

      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
      const slabOcc = this.getOpaqueSlabOccluder(this.raycaster);
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      const validHit = hits.find(h => {
        if (!this._isObjectChainVisible(h.object)) return false;
        const p = this.store?.getPart?.(h.object?.userData?.partId);
        if (!p) return false;
        const hitLvId = this.resolveHitVisualLevelId(h.object, p);
        const isUpperPortalHit = hitLvId !== (p.levelId || 'lv-1');
        const hitInteractive = isUpperPortalHit
          ? (this.store.isLevelInteractive ? this.store.isLevelInteractive(hitLvId) : true)
          : (this.store.isPartInteractive ? this.store.isPartInteractive(p) : true);
        if (!hitInteractive) return false;
        if (slabOcc && slabOcc.levelId !== hitLvId && slabOcc.distance + 0.025 < h.distance) return false;
        return true;
      });
      if (validHit) {
        const pid = validHit.object.userData.partId;
        if (pid) {
          if (e.shiftKey) {
            if (this.store.selectedIds.has(pid)) this.store.selectedIds.delete(pid);
            else this.store.selectedIds.add(pid);
          } else {
            this.store.selectedIds = new Set([pid]);
          }
          this.store.emit('selection');
          this.requestRender();
        }
      }
    });
  }

  /**
   * Xác định tầng hiển thị thực tế của 1 Mesh được tia raycast bắn trúng
   * (ưu tiên cổng thang máy tầng trên `portalLevelId` hoặc tầng reparent động `_lastLevelId` khi xe/OP đang đi thang máy).
   */
  resolveHitVisualLevelId(obj, part = null) {
    let cur = obj;
    while (cur && cur !== this.rootGroup) {
      if (cur.userData?.portalLevelId) return cur.userData.portalLevelId;
      if (cur.userData?.levelId) return cur.userData.levelId;
      cur = cur.parent;
    }
    const pid = part?.id || obj?.userData?.partId || null;
    if (pid && this.partGroups?.has(pid)) {
      const ent = this.partGroups.get(pid);
      if (ent?._lastLevelId) return ent._lastLevelId;
    }
    return part?.levelId || 'lv-1';
  }

  /**
   * Tìm tấm sàn đặc ('full', không phải X-Ray 'ghost') gần camera nhất chắn tia raycast hiện tại.
   * Ngăn chặn triệt để hiện tượng click / kéo chọn / bắt tay nắm xuyên qua sàn bê tông tầng trên xuống tầng dưới,
   * đồng thời vẫn cho phép click xuyên sàn khi người dùng chủ động bật Làm mờ X-Ray ('ghost')!
   */
  getOpaqueSlabOccluder(raycaster = this.raycaster) {
    if (!raycaster || !this.slabPickables?.length || !this.store) return null;
    const slabHits = raycaster.intersectObjects(this.slabPickables, false);
    if (!slabHits.length) return null;
    const slabs = this.store.factory?.slabs || [];
    for (let i = 0; i < slabHits.length; i++) {
      const sh = slabHits[i];
      if (!this._isObjectChainVisible(sh.object)) continue;
      if (sh.object?.userData?.isWorkshopRoofCap) continue;
      const sid = sh.object?.userData?.slabId;
      const s = sid ? slabs.find(x => x.id === sid) : null;
      const lvId = s?.levelId || this.resolveHitVisualLevelId(sh.object, null);
      const disp = s && this.store.getSlabDisplayState
        ? this.store.getSlabDisplayState(s)
        : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full');
      if (disp !== 'full') continue;
      const lvSt = this._spatialLvState?.get(lvId);
      if (lvSt && lvSt.curOp < 0.82) continue;
      return { distance: sh.distance, levelId: lvId, slabId: sid || null };
    }
    return null;
  }

  isObjectOccludedByOpaqueSlab(hitObj, hitDistance, hitLevelId = null, raycaster = this.raycaster) {
    const occ = this.getOpaqueSlabOccluder(raycaster);
    if (!occ) return false;
    const lvId = hitLevelId || this.resolveHitVisualLevelId(hitObj, null);
    return occ.levelId !== lvId && (occ.distance + 0.025 < hitDistance);
  }

  isWorldPointOccludedByOpaqueSlab(worldPtM, targetLevelId = 'lv-1') {
    if (!this.THREE || !this.camera || !this.slabPickables?.length || !worldPtM) return false;
    if (!this._occProbeRay) {
      this._occProbeRay = new this.THREE.Raycaster();
      this._occProbeDir = new this.THREE.Vector3();
    }
    const camPos = this.camera.position;
    if (this.camera.isOrthographicCamera) {
      this.camera.getWorldDirection(this._occProbeDir);
      const backOrigin = new this.THREE.Vector3(
        worldPtM.x - this._occProbeDir.x * 250,
        worldPtM.y - this._occProbeDir.y * 250,
        worldPtM.z - this._occProbeDir.z * 250
      );
      this._occProbeRay.set(backOrigin, this._occProbeDir);
      this._occProbeRay.near = 0;
      this._occProbeRay.far = 250;
      const occ = this.getOpaqueSlabOccluder(this._occProbeRay);
      return Boolean(occ && occ.levelId !== targetLevelId && occ.distance + 0.025 < 250);
    }
    this._occProbeDir.set(worldPtM.x - camPos.x, worldPtM.y - camPos.y, worldPtM.z - camPos.z);
    const dist = this._occProbeDir.length();
    if (dist <= 1e-4) return false;
    this._occProbeDir.multiplyScalar(1 / dist);
    this._occProbeRay.set(camPos, this._occProbeDir);
    this._occProbeRay.near = 0;
    this._occProbeRay.far = dist;
    const occ = this.getOpaqueSlabOccluder(this._occProbeRay);
    return Boolean(occ && occ.levelId !== targetLevelId && occ.distance + 0.025 < dist);
  }

  _attachConveyorEndHandles(THREE, g, part, L, H) {
    const rimMat = new THREE.MeshBasicMaterial({ color: 0x0f766e });
    const knobMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.001, depthWrite: false });
    const slopeM = getConveyorSlopeMetrics(part);
    for (const endSign of [-1, 1]) {
      const hy = (slopeM.isSloped ? (endSign < 0 ? slopeM.h1M : slopeM.h2M) : H) + 0.055;
      const hx = endSign * (L * 0.5 + 0.06);
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.044, 0.24), rimMat);
      rim.position.set(hx, hy, 0);
      g.add(rim);
      const knob = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.052, 0.18), knobMat);
      knob.position.set(hx, hy + 0.005, 0);
      g.add(knob);
      // Mũi tên chỉ hướng kéo giãn
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.095, 8), knobMat);
      arrow.rotation.z = endSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      arrow.position.set(hx + endSign * 0.085, hy + 0.005, 0);
      g.add(arrow);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.44), hitMat);
      hit.position.set(hx + endSign * 0.03, hy, 0);
      hit.userData.convEndHandle = { partId: part.id, endSign };
      g.add(hit);
      this.convEndHandlePickables.push(hit);
    }
  }

  pickConvEndHandleAt(clientX, clientY) {
    if (this.mode !== 'three' || !this.camera || !this.convEndHandlePickables?.length || this.store?.floorPickerOpen) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const slabOcc = this.getOpaqueSlabOccluder(this.raycaster);
    const hits = this.raycaster.intersectObjects(this.convEndHandlePickables, false);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!this._isObjectChainVisible(h.object)) continue;
      const ch = h.object?.userData?.convEndHandle;
      if (!ch?.partId) continue;
      const p = this.store?.getPart?.(ch.partId);
      if (!p || (this.store.isPartInteractive && !this.store.isPartInteractive(p))) continue;
      const pLv = this.resolveHitVisualLevelId(h.object, p);
      if (slabOcc && slabOcc.levelId !== pLv && slabOcc.distance + 0.025 < h.distance) continue;
      return ch;
    }
    return null;
  }

  pickChuteNodeAt(clientX, clientY) {
    if (this.mode !== 'three' || !this.camera || !this.chuteNodePickables?.length || this.store?.floorPickerOpen) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const hits = this.raycaster.intersectObjects(this.chuteNodePickables, false);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!this._isObjectChainVisible(h.object)) continue;
      const nh = h.object?.userData?.chuteNodeHandle;
      if (!nh?.partId) continue;
      const p = this.store?.getPart?.(nh.partId);
      if (!p || !Array.isArray(p.chutePath) || nh.nodeIdx < 0 || nh.nodeIdx >= p.chutePath.length) continue;
      return nh;
    }
    return null;
  }

  pickRailDeviceAt(clientX, clientY) {
    if (this.mode !== 'three' || !this.camera || !this.railDevicePickables?.length || this.store?.floorPickerOpen) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const slabOcc = this.getOpaqueSlabOccluder(this.raycaster);
    const rawHits = this.raycaster.intersectObjects(this.railDevicePickables, false);
    const hits = rawHits.filter(h => {
      if (!this._isObjectChainVisible(h.object)) return false;
      const rd = h.object?.userData?.railDevice;
      if (!rd?.partId) return false;
      const p = this.store?.getPart?.(rd.partId);
      if (!p || (this.store.isPartInteractive && !this.store.isPartInteractive(p))) return false;
      const pLv = this.resolveHitVisualLevelId(h.object, p);
      if (slabOcc && slabOcc.levelId !== pLv && slabOcc.distance + 0.025 < h.distance) return false;
      return true;
    });
    if (hits.length) {
      // Ưu tiên món nằm trên băng tải đang chọn nếu khoảng cách tia gần tương đương nhau
      const selHit = hits.find(h =>
        this.store.selectedIds?.has(h.object?.userData?.railDevice?.partId) &&
        h.distance <= hits[0].distance + 0.35
      );
      return (selHit || hits[0]).object?.userData?.railDevice || null;
    }

    // Dự phòng hít màn hình (<= 18px) tới tâm các hitbox rail_dev_hit_* (chỉ xét thiết bị đang hiển thị, tương tác được và không bị sàn tầng trên che khuất!)
    const THREE = this.THREE;
    if (!THREE) return null;
    const seen = new Set();
    let bestDev = null;
    let bestScore = Infinity;
    const wPos = new THREE.Vector3();
    const worldPt = new THREE.Vector3();
    for (const obj of this.railDevicePickables) {
      const rd = obj.userData?.railDevice;
      if (!rd?.partId) continue;
      if (!obj.name?.startsWith('rail_dev_hit_')) continue;
      if (!this._isObjectChainVisible(obj)) continue;
      const hostPart = this.store?.getPart?.(rd.partId);
      if (!hostPart || (this.store.isPartInteractive && !this.store.isPartInteractive(hostPart))) continue;
      const key = `${rd.partId}:${rd.deviceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      obj.getWorldPosition(worldPt);
      wPos.copy(worldPt).project(this.camera);
      if (wPos.z > 1 || wPos.z < -1) continue;
      const sx = rect.left + (wPos.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-wPos.y * 0.5 + 0.5) * rect.height;
      const pxDist = Math.hypot(sx - clientX, sy - clientY);
      const isSelHost = this.store.selectedIds?.has(rd.partId);
      const maxR = isSelHost ? 20 : 14;
      if (pxDist <= maxR) {
        const hostLv = this.resolveHitVisualLevelId(obj, hostPart);
        if (slabOcc && slabOcc.levelId !== hostLv) {
          const dToCam = this.camera.position.distanceTo(worldPt);
          if (slabOcc.distance + 0.025 < dToCam) continue;
        }
        if (this.isWorldPointOccludedByOpaqueSlab(worldPt, hostLv)) continue;
        const score = pxDist - (isSelHost ? 4 : 0);
        if (score < bestScore) {
          bestScore = score;
          bestDev = rd;
        }
      }
    }
    return bestDev;
  }

  setHoveredRailDevice(railHit) {
    if (!this.railHoverGroup || !this.THREE) return;
    const nextKey = railHit ? `${railHit.partId}:${railHit.deviceId}` : null;
    if (nextKey === this._hoveredRailKey && !railHit) return;
    this._hoveredRailKey = nextKey;
    this._disposeOverlayGroup(this.railHoverGroup);
    if (!railHit) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const targetHit = this.railDevicePickables.find(
      o => o.name === `rail_dev_hit_${railHit.deviceId}` && o.userData?.railDevice?.partId === railHit.partId
    ) || this.railDevicePickables.find(
      o => o.userData?.railDevice?.deviceId === railHit.deviceId && o.userData?.railDevice?.partId === railHit.partId
    );
    if (!targetHit) {
      this.requestRender();
      return;
    }
    const bb = new THREE.Box3().setFromObject(targetHit);
    if (bb.isEmpty()) {
      this.requestRender();
      return;
    }
    const sz = new THREE.Vector3();
    const ctr = new THREE.Vector3();
    bb.getSize(sz);
    bb.getCenter(ctr);
    const wireGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(Math.max(0.18, sz.x), Math.max(0.14, sz.y), Math.max(0.18, sz.z))
    );
    const wireMat = new THREE.LineBasicMaterial({ color: 0x06b6d4 });
    const wire = new THREE.LineSegments(wireGeo, wireMat);
    wire.position.copy(ctr);
    this.railHoverGroup.add(wire);
    this.requestRender();
  }

  /**
   * Cập nhật nhanh tọa độ camera cho chế độ Trình chiếu (bỏ qua OrbitControls 'change' + tránh reflow ViewCube 60Hz & tránh double-render!)
   */
  setCameraPoseFastMm(posMm, tgtMm, nowMs = 0) {
    if (!this.camera || !posMm || !tgtMm) return;
    // Khóa ngay vòng damping quán tính của OrbitControls để không tranh chấp tọa độ gây nháy khung hình khi đạo diễn tự lái camera
    if (this._dampingRafId) {
      cancelAnimationFrame(this._dampingRafId);
      this._dampingRafId = null;
    }
    this.camPosMm = { x: posMm.x, y: posMm.y, z: posMm.z };
    this.camTargetMm = { x: tgtMm.x, y: tgtMm.y, z: tgtMm.z };
    this.camera.position.set(posMm.x * MM_TO_M, posMm.z * MM_TO_M, posMm.y * MM_TO_M);
    if (this.controls) {
      this.controls.target.set(tgtMm.x * MM_TO_M, tgtMm.z * MM_TO_M, tgtMm.y * MM_TO_M);
    }
    this.camera.lookAt(tgtMm.x * MM_TO_M, tgtMm.z * MM_TO_M, tgtMm.y * MM_TO_M);
    this._syncCleanroomCeilingVisibility();
    // Ẩn mềm các nhãn nổi Sprite (depthTest:false) nằm quá sát mặt kính camera (< 2.6m) trong chế độ Trình chiếu để triệt tiêu vệt phóng đại quét ngang
    if (this._presentationActive && this.showFloatingLabels !== false && this._floatingLabelSprites?.length) {
      if (!this._tmpLabelWorldPos && this.THREE) {
        this._tmpLabelWorldPos = new this.THREE.Vector3();
      }
      const wp = this._tmpLabelWorldPos;
      if (wp) {
        const cx = this.camera.position.x;
        const cy = this.camera.position.y;
        const cz = this.camera.position.z;
        const selIds = this.store?.selectedIds;
        for (let i = 0; i < this._floatingLabelSprites.length; i++) {
          const sp = this._floatingLabelSprites[i];
          if (!sp || sp.userData?.staticHidden) continue;
          sp.getWorldPosition(wp);
          const dx = wp.x - cx;
          const dy = wp.y - cy;
          const dz = wp.z - cz;
          const distSq = dx * dx + dy * dy + dz * dz;
          const keepFar = Boolean(
            sp.userData?._lodKeepVisible ||
            (sp.userData?._lodPartId && selIds?.has(sp.userData._lodPartId))
          );
          sp.visible = distSq >= 6.76 && (distSq <= 784.0 || keepFar);
        }
      }
    }
    // Giãn nhịp đồng bộ ViewCube 3D xuống ~15Hz khi camera tự lướt để tránh DOM style thrashing 60Hz
    const ts = nowMs || performance.now();
    if (!this._lastFastCubeSync || (ts - this._lastFastCubeSync) >= 66) {
      this._lastFastCubeSync = ts;
      this._notifyCameraChange();
    }
    this.requestRender();
  }

  _applyPoseToThreeCamera(opts = {}) {
    if (!this.camera) return;
    this.camera.position.set(
      this.camPosMm.x * MM_TO_M,
      this.camPosMm.z * MM_TO_M,
      this.camPosMm.y * MM_TO_M
    );
    if (this.controls) {
      this.controls.target.set(
        this.camTargetMm.x * MM_TO_M,
        this.camTargetMm.z * MM_TO_M,
        this.camTargetMm.y * MM_TO_M
      );
      this.controls.update();
    } else {
      this.camera.lookAt(
        this.camTargetMm.x * MM_TO_M,
        this.camTargetMm.z * MM_TO_M,
        this.camTargetMm.y * MM_TO_M
      );
    }
    this._updateUndersideFloorVisibility();
    if (!opts.skipNotify) {
      this._notifyCameraChange();
    }
  }

  _syncPoseFromThreeCamera() {
    if (!this.camera || !this.controls) return;
    this.camPosMm = {
      x: Math.round(this.camera.position.x / MM_TO_M),
      y: Math.round(this.camera.position.z / MM_TO_M),
      z: Math.round(this.camera.position.y / MM_TO_M)
    };
    this.camTargetMm = {
      x: Math.round(this.controls.target.x / MM_TO_M),
      y: Math.round(this.controls.target.z / MM_TO_M),
      z: Math.round(this.controls.target.y / MM_TO_M)
    };
  }

  setCameraChangeCallback(fn) {
    this._cameraChangeCb = typeof fn === 'function' ? fn : null;
    this._notifyCameraChange();
  }

  _notifyCameraChange() {
    if (this._cameraChangeCb && this.camera) {
      try { this._cameraChangeCb(this.camera, this.projectionMode); } catch (_) {}
    }
  }

  _updateUndersideFloorVisibility() {
    if (!this.camera || !this.slabPickables) return;
    const isUnder = this.camera.position.y < -0.15;
    if (isUnder === this._bottomViewActive) return;
    this._bottomViewActive = isUnder;
    for (const mesh of this.slabPickables) {
      if (!mesh?.material) continue;
      if (isUnder) {
        if (!mesh.userData._undersideOrigMat) {
          const orig = mesh.material;
          mesh.userData._undersideOrigMat = orig;
          const mkUnder = (m) => {
            if (!m?.clone) return m;
            const c = m.clone();
            c.userData = { ...(m.userData || {}), _sharedCached: false };
            c.transparent = true;
            c.opacity = Math.min(m.opacity ?? 1, 0.24);
            c.needsUpdate = true;
            return c;
          };
          mesh.material = Array.isArray(orig) ? orig.map(mkUnder) : mkUnder(orig);
        }
      } else if (mesh.userData._undersideOrigMat) {
        const cur = mesh.material;
        mesh.material = mesh.userData._undersideOrigMat;
        delete mesh.userData._undersideOrigMat;
        const curList = Array.isArray(cur) ? cur : [cur];
        for (const cm of curList) {
          if (cm && !cm.userData?._sharedCached) cm.dispose?.();
        }
      }
    }
  }

  _updateOrthoFrustum() {
    if (!this.orthoCamera || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const aspect = rect.width && rect.height ? (rect.width / rect.height) : 1.5;
    const halfH = Math.max(1.2, this.orthoHalfH || 14);
    this.orthoCamera.left = -halfH * aspect;
    this.orthoCamera.right = halfH * aspect;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();
  }

  setProjectionMode(mode) {
    const next = mode === 'ortho' ? 'ortho' : 'persp';
    if (this.mode !== 'three' || !this.perspCamera || !this.orthoCamera || !this.controls) {
      this.projectionMode = next;
      return this.projectionMode;
    }
    if (this.projectionMode === next) return this.projectionMode;

    const pos = this.camera.position.clone();
    const tgt = this.controls.target.clone();
    const dir = pos.clone().sub(tgt);
    const dist = Math.max(2.0, dir.length());
    const fovRad = degToRad(this.perspCamera.fov || 42);

    if (next === 'ortho') {
      this.orthoHalfH = Math.max(1.5, dist * Math.tan(fovRad * 0.5));
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(pos);
      this.orthoCamera.up.copy(this.camera.up);
      this._updateOrthoFrustum();
      this.camera = this.orthoCamera;
    } else {
      const effHalfH = (this.orthoHalfH || 14) / Math.max(0.05, this.orthoCamera.zoom || 1);
      const newDist = Math.max(2.0, Math.min(400, effHalfH / Math.tan(fovRad * 0.5)));
      const normDir = dir.lengthSq() > 1e-6 ? dir.normalize() : new this.THREE.Vector3(0, 1, 0.2).normalize();
      this.perspCamera.position.copy(tgt).addScaledVector(normDir, newDist);
      this.perspCamera.up.copy(this.camera.up);
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width && rect.height) this.perspCamera.aspect = rect.width / rect.height;
      this.perspCamera.updateProjectionMatrix();
      this.camera = this.perspCamera;
    }

    this.projectionMode = next;
    this.controls.object = this.camera;
    this.controls.target.copy(tgt);
    this.controls.update();
    this._notifyCameraChange();
    this._syncPoseFromThreeCamera();
    this._syncFloatingLabelsDistanceLod();
    this._notifyCameraChange();
    this.requestRender();
    return this.projectionMode;
  }

  cancelCameraFly() {
    if (this._flyAnimId) {
      cancelAnimationFrame(this._flyAnimId);
      this._flyAnimId = null;
    }
  }

  // ========================================================================
  // PHẦN B: FALLBACK 3D ENGINE THUẦN CANVAS (NẾU MẤT MẠNG HOÀN TOÀN)
  // ========================================================================
  _setupFallbackCanvas3D() {
    this.ctx2d = this.canvas.getContext('2d');
    this.fbYaw = -0.62;
    this.fbPitch = 0.58;
    this.fbDist = 78000;

    let dragging = false, btn = 0, lx = 0, ly = 0, moved = false;
    this.fbHitBoxes = [];

    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      dragging = true; moved = false; btn = e.button; lx = e.clientX; ly = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lx, dy = e.clientY - ly;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      lx = e.clientX; ly = e.clientY;
      if (btn === 0 && !e.shiftKey) {
        this.fbYaw += dx * 0.008;
        this.fbPitch = Math.max(0.15, Math.min(1.48, this.fbPitch + dy * 0.007));
      } else {
        const panScale = this.fbDist * 0.0014;
        this.camTargetMm.x -= (dx * Math.cos(this.fbYaw) + dy * Math.sin(this.fbYaw)) * panScale;
        this.camTargetMm.y -= (-dx * Math.sin(this.fbYaw) + dy * Math.cos(this.fbYaw)) * panScale;
      }
      this.requestRender();
    });
    this.canvas.addEventListener('pointerup', (e) => {
      dragging = false;
      if (!moved && btn === 0) {
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left, my = e.clientY - rect.top;
        for (let i = this.fbHitBoxes.length - 1; i >= 0; i--) {
          const hb = this.fbHitBoxes[i];
          if (mx >= hb.x && mx <= hb.x + hb.w && my >= hb.y && my <= hb.y + hb.h) {
            this.store.selectedIds = new Set([hb.id]);
            this.store.emit('selection');
            break;
          }
        }
      }
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.fbDist = Math.max(6000, Math.min(260000, this.fbDist * (e.deltaY < 0 ? 0.88 : 1.14)));
      this.requestRender();
    }, { passive: false });
  }

  _renderFallback3D() {
    const rect = this.canvas.getBoundingClientRect();
    const W = rect.width, H = rect.height;
    if (!W || !H || !this.ctx2d) return;
    const ctx = this.ctx2d;
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    ctx.fillStyle = light ? '#eef2f7' : '#0b0f17';
    ctx.fillRect(0, 0, W, H);

    const tx = this.camTargetMm.x, ty = this.camTargetMm.y, tz = this.camTargetMm.z;
    const cosY = Math.cos(this.fbYaw), sinY = Math.sin(this.fbYaw);
    const cosP = Math.cos(this.fbPitch), sinP = Math.sin(this.fbPitch);
    const fov = Math.min(W, H) * 1.15;

    const proj = (wx, wy, wz) => {
      const dx = wx - tx, dy = wy - ty, dz = wz - tz;
      const rx = dx * cosY - dy * sinY;
      const ry = dx * sinY + dy * cosY;
      const cy3 = ry * cosP - dz * sinP;
      const cz3 = ry * sinP + dz * cosP;
      const depth = this.fbDist + cy3;
      if (depth < 800) return null;
      const s = fov / depth;
      return { x: W * 0.5 + rx * s, y: H * 0.52 - cz3 * s, depth };
    };

    // Vẽ lưới sàn
    const meta = this.store.factory.meta;
    ctx.strokeStyle = light ? '#cbd5e1' : '#1e293b';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= meta.width; gx += meta.gridStepX) {
      const a = proj(gx, 0, 0), b = proj(gx, meta.depth, 0);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    for (let gy = 0; gy <= meta.depth; gy += meta.gridStepY) {
      const a = proj(0, gy, 0), b = proj(meta.width, gy, 0);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }

    const boxes = [];
    for (const p of this.store.factory.parts) {
      const st = this.store.getPartDisplayState(p);
      if (st === 'hidden') continue;
      const cp = proj(p.x, p.y, (p.z || 0) + p.h * 0.5);
      if (!cp) continue;
      boxes.push({ p, st, depth: cp.depth, isSel: this.store.selectedIds.has(p.id) });
    }
    boxes.sort((a, b) => b.depth - a.depth);
    this.fbHitBoxes = [];

    for (const { p, st, isSel } of boxes) {
      const rad = degToRad(p.rotDeg || 0);
      const c = Math.cos(rad), s = Math.sin(rad);
      const hl = p.l * 0.5, hw = p.w * 0.5;
      const z0 = p.z || 0, z1 = z0 + p.h;
      const corners = [
        [-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]
      ].map(([lx, ly]) => ({ x: p.x + lx * c - ly * s, y: p.y + lx * s + ly * c }));

      const pts = [
        ...corners.map(q => proj(q.x, q.y, z0)),
        ...corners.map(q => proj(q.x, q.y, z1))
      ];
      if (pts.some(pt => !pt)) continue;

      ctx.save();
      ctx.globalAlpha = st === 'ghost' ? 0.11 : 0.88;
      ctx.fillStyle = st === 'ghost' ? '#64748b' : p.color;
      ctx.strokeStyle = isSel ? '#ffffff' : (st === 'ghost' ? '#475569' : p.color);
      ctx.lineWidth = isSel ? 1.8 : 0.8;

      const faces = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]];
      faces.sort((fa, fb) =>
        (fb.reduce((sum, i) => sum + pts[i].depth, 0)) - (fa.reduce((sum, i) => sum + pts[i].depth, 0))
      );
      for (let fi = 2; fi < 5; fi++) {
        const f = faces[fi];
        ctx.beginPath();
        ctx.moveTo(pts[f[0]].x, pts[f[0]].y);
        for (let k = 1; k < 4; k++) ctx.lineTo(pts[f[k]].x, pts[f[k]].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      if (st === 'full') {
        const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
        this.fbHitBoxes.push({
          id: p.id,
          x: Math.min(...xs), y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)
        });
      }
    }
  }

  // ========================================================================
  // API CHUNG ĐIỀU KHIỂN CAMERA, BAY MƯỢT (FLY-TO), RESIZE & CHỤP ẢNH
  // ========================================================================
  getCameraPoseMm() {
    if (this.mode === 'three') this._syncPoseFromThreeCamera();
    return {
      camPos: { ...this.camPosMm },
      camTarget: { ...this.camTargetMm }
    };
  }

  _getCurrentViewingAngles() {
    const pose = this.getCameraPoseMm();
    const dx = (pose.camPos.x || 0) - (pose.camTarget.x || 0);
    const dy = (pose.camPos.y || 0) - (pose.camTarget.y || 0);
    const dz = (pose.camPos.z || 0) - (pose.camTarget.z || 0);
    const horiz = Math.hypot(dx, dy);
    const dist = Math.hypot(dx, dy, dz);
    // Mặc định góc 3/4 Isometric chuẩn kiến trúc (-23.9°) nếu camera đang nhìn thẳng đứng từ đỉnh/đáy
    const defaultYaw = Math.atan2(-0.35, 0.79);
    const yaw = horiz > 250 ? Math.atan2(dx, dy) : defaultYaw;
    const rawPitch = dist > 250 ? Math.asin(Math.max(-1, Math.min(1, dz / dist))) : 0.58;
    const pitch = Math.max(0.46, Math.min(0.96, rawPitch));
    return { yaw, pitch, horiz, dist };
  }

  flyToPoseMm(camPos, camTarget, durationMs = 540, opts = {}) {
    this.cancelCameraFly();
    if (this._dampingRafId) {
      cancelAnimationFrame(this._dampingRafId);
      this._dampingRafId = null;
    }
    const curPose = this.getCameraPoseMm();
    const startPos = { ...curPose.camPos };
    const startTgt = { ...curPose.camTarget };
    const startHalfH = this.orthoHalfH || 14;
    const endDistM = Math.max(2.0, Math.hypot(
      (camPos.x - camTarget.x) * MM_TO_M,
      (camPos.y - camTarget.y) * MM_TO_M,
      (camPos.z - camTarget.z) * MM_TO_M
    ));
    const endHalfH = opts.orthoHalfH ?? Math.max(2.0, endDistM * Math.tan(degToRad(42) * 0.5));
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    if (this.controls) {
      const wantUnder = (camPos.z || 0) < -100;
      this.controls.maxPolarAngle = wantUnder ? (Math.PI - 0.02) : (Math.PI * 0.492);
    }

    // Phân tích tọa độ cầu (Azimuth, Pitch, Radius) để camera lướt theo cung tròn tự nhiên, không cắt xuyên khối nhà
    const sDx = startPos.x - startTgt.x;
    const sDy = startPos.y - startTgt.y;
    const sDz = startPos.z - startTgt.z;
    const eDx = camPos.x - camTarget.x;
    const eDy = camPos.y - camTarget.y;
    const eDz = camPos.z - camTarget.z;
    const sHoriz = Math.hypot(sDx, sDy);
    const eHoriz = Math.hypot(eDx, eDy);
    const sR = Math.hypot(sDx, sDy, sDz);
    const eR = Math.hypot(eDx, eDy, eDz);
    const useSphericalArc = sHoriz > 180 && eHoriz > 180 && sR > 220 && eR > 220;
    const yaw0 = useSphericalArc ? Math.atan2(sDx, sDy) : 0;
    const yaw1 = useSphericalArc ? Math.atan2(eDx, eDy) : 0;
    const dYaw = useSphericalArc ? ((((yaw1 - yaw0) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI : 0;
    const pitch0 = useSphericalArc ? Math.asin(Math.max(-1, Math.min(1, sDz / sR))) : 0;
    const pitch1 = useSphericalArc ? Math.asin(Math.max(-1, Math.min(1, eDz / eR))) : 0;

    const step = (now) => {
      try {
        const nowVal = now || ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
        const u = durationMs <= 0 ? 1 : Math.max(0, Math.min(1, (nowVal - t0) / durationMs));
        // Đường cong S-Curve bất đối xứng C²: xuất phát êm (v=0 tại u=0, không giật khung đầu) & hạ cánh mượt như nhung
        const s = u * u * (3 - 2 * u);
        const ease = 1 - Math.pow(1 - s, 1.55);

        this.camTargetMm = {
          x: startTgt.x + (camTarget.x - startTgt.x) * ease,
          y: startTgt.y + (camTarget.y - startTgt.y) * ease,
          z: startTgt.z + (camTarget.z - startTgt.z) * ease
        };

        if (useSphericalArc && u < 1) {
          const curYaw = yaw0 + dYaw * ease;
          const curPitch = pitch0 + (pitch1 - pitch0) * ease;
          const curR = sR + (eR - sR) * ease;
          const cosP = Math.cos(curPitch);
          this.camPosMm = {
            x: this.camTargetMm.x + Math.sin(curYaw) * cosP * curR,
            y: this.camTargetMm.y + Math.cos(curYaw) * cosP * curR,
            z: this.camTargetMm.z + Math.sin(curPitch) * curR
          };
        } else {
          this.camPosMm = {
            x: startPos.x + (camPos.x - startPos.x) * ease,
            y: startPos.y + (camPos.y - startPos.y) * ease,
            z: startPos.z + (camPos.z - startPos.z) * ease
          };
        }

        if (this.mode === 'three') {
          if (this.projectionMode === 'ortho' && this.orthoCamera) {
            this.orthoHalfH = startHalfH + (endHalfH - startHalfH) * ease;
            this.orthoCamera.zoom = 1;
            this._updateOrthoFrustum();
          }
          const prevDamp = this.controls ? this.controls.enableDamping : false;
          if (this.controls) this.controls.enableDamping = false;
          try {
            this._applyPoseToThreeCamera({ skipNotify: true });
          } finally {
            if (this.controls) this.controls.enableDamping = prevDamp;
          }
          this._syncFloatingLabelsDistanceLod();
          if (u >= 1 || !this._lastFlyCubeSync || (nowVal - this._lastFlyCubeSync) >= 66) {
            this._lastFlyCubeSync = nowVal;
            this._notifyCameraChange();
          }
        } else {
          const dx = this.camPosMm.x - this.camTargetMm.x;
          const dy = this.camPosMm.y - this.camTargetMm.y;
          const dz = this.camPosMm.z - this.camTargetMm.z;
          this.fbDist = Math.max(8000, Math.hypot(dx, dy, dz));
          if (u >= 1 || !this._lastFlyCubeSync || (nowVal - this._lastFlyCubeSync) >= 66) {
            this._lastFlyCubeSync = nowVal;
            this._notifyCameraChange();
          }
        }
        this.requestRender();

        if (u < 1) {
          this._flyAnimId = requestAnimationFrame(step);
        } else {
          this._flyAnimId = null;
          try { opts.onComplete?.(); } catch (_) {}
        }
      } catch (_) {
        this._flyAnimId = null;
      }
    };
    this._flyAnimId = requestAnimationFrame(step);
  }

  frameVisibleOrSelected(onlySelected = false, topDown = false) {
    const b = computeVisibleBounds(this.store, onlySelected);
    const dist = Math.max(9000, b.span * 0.78);
    const baseZ = Number(b.cz) || 0;
    const target = { x: b.cx, y: b.cy, z: baseZ };
    const pos = topDown
      ? { x: b.cx, y: b.cy + 100, z: baseZ + dist * 1.25 }
      : { x: b.cx - dist * 0.18, y: b.cy + dist * 0.92, z: baseZ + dist * 0.68 };
    this.flyToPoseMm(pos, target, 380);
  }

  flyToStandardView(viewId = 'iso', boundsOverride = null, durationMs = 420) {
    const b = boundsOverride || computeVisibleBounds(this.store, false);
    const dist = Math.max(8500, (b.span || 12000) * 0.88);
    const target = { x: b.cx, y: b.cy, z: b.cz ?? 800 };
    let pos;
    switch (viewId) {
      case 'top':
        pos = { x: target.x, y: target.y + 40, z: target.z + dist * 1.28 };
        break;
      case 'bottom':
      case 'bot':
        pos = { x: target.x, y: target.y + 40, z: target.z - dist * 1.28 };
        break;
      case 'front':
        pos = { x: target.x, y: target.y + dist * 1.18, z: target.z + dist * 0.08 };
        break;
      case 'back':
        pos = { x: target.x, y: target.y - dist * 1.18, z: target.z + dist * 0.08 };
        break;
      case 'right':
        pos = { x: target.x + dist * 1.18, y: target.y, z: target.z + dist * 0.08 };
        break;
      case 'left':
        pos = { x: target.x - dist * 1.18, y: target.y, z: target.z + dist * 0.08 };
        break;
      case 'iso_ne':
        pos = { x: target.x + dist * 0.78, y: target.y - dist * 0.78, z: target.z + dist * 0.68 };
        break;
      case 'iso_nw':
        pos = { x: target.x - dist * 0.78, y: target.y - dist * 0.78, z: target.z + dist * 0.68 };
        break;
      case 'iso_se':
        pos = { x: target.x + dist * 0.78, y: target.y + dist * 0.78, z: target.z + dist * 0.68 };
        break;
      case 'iso_sw':
        pos = { x: target.x - dist * 0.78, y: target.y + dist * 0.78, z: target.z + dist * 0.68 };
        break;
      case 'iso':
      default:
        pos = { x: target.x - dist * 0.22, y: target.y + dist * 0.94, z: target.z + dist * 0.70 };
        break;
    }
    this.flyToPoseMm(pos, target, durationMs);
  }

  rollAzimuthDeg(deltaDeg = 90) {
    const pose = this.getCameraPoseMm();
    const dx = pose.camPos.x - pose.camTarget.x;
    const dy = pose.camPos.y - pose.camTarget.y;
    const rad = degToRad(deltaDeg);
    const c = Math.cos(rad), s = Math.sin(rad);
    const nx = pose.camTarget.x + dx * c - dy * s;
    const ny = pose.camTarget.y + dx * s + dy * c;
    this.flyToPoseMm({ x: nx, y: ny, z: pose.camPos.z }, pose.camTarget, 260);
  }

  orbitByScreenDelta(dxPx, dyPx) {
    if (this.mode !== 'three' || !this.camera || !this.controls) return;
    this.cancelCameraFly();
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new this.THREE.Spherical().setFromVector3(offset);
    sph.theta -= dxPx * 0.0085;
    sph.phi -= dyPx * 0.0085;
    const maxPhi = this.controls.maxPolarAngle || Math.PI * 0.492;
    sph.phi = Math.max(0.03, Math.min(maxPhi, sph.phi));
    offset.setFromSpherical(sph);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this._notifyCameraChange();
    this._syncPoseFromThreeCamera();
    this._updateUndersideFloorVisibility();
    this._notifyCameraChange();
    this.requestRender();
  }

  computeLineBoundsMm(lineKey, lineIndex = null) {
    if (!lineKey || lineKey === 'ALL') return computeVisibleBounds(this.store, false);
    const parts = this.store.factory.parts || [];
    const markings = this.store.factory.floorMarkings || [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = 1400;
    let count = 0;

    for (const fm of markings) {
      const mLine = lineIndex?.markingToLine?.get(fm.id);
      const lk = mLine?.lineKey || '';
      if (lk && lk.toUpperCase() === String(lineKey).toUpperCase()) {
        minX = Math.min(minX, fm.x);
        minY = Math.min(minY, fm.y);
        maxX = Math.max(maxX, fm.x + fm.w);
        maxY = Math.max(maxY, fm.y + fm.d);
        count++;
      }
    }
    for (const p of parts) {
      const pl = lineIndex?.resolvePartLine?.(p);
      if (pl?.lineKey && pl.lineKey.toUpperCase() === String(lineKey).toUpperCase()) {
        const hl = (p.l || 1000) * 0.5;
        const hw = (p.w || 1000) * 0.5;
        const r = Math.max(hl, hw);
        minX = Math.min(minX, p.x - r);
        minY = Math.min(minY, p.y - r);
        maxX = Math.max(maxX, p.x + r);
        maxY = Math.max(maxY, p.y + r);
        maxZ = Math.max(maxZ, (p.z || 0) + (p.h || 1200));
        count++;
      }
    }
    if (!count || !Number.isFinite(minX)) return computeVisibleBounds(this.store, false);
    const spanX = Math.max(3000, maxX - minX);
    const spanY = Math.max(3000, maxY - minY);
    return {
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      cz: Math.min(1200, maxZ * 0.35),
      minX, maxX, minY, maxY,
      spanX, spanY,
      span: Math.max(spanX, spanY)
    };
  }

  setLineSpotlight(lineKey = null, soloMode = false, lineIndex = null) {
    const prevActive = Boolean(this._spotlightLineKey);
    this._spotlightLineKey = (lineKey && lineKey !== 'ALL') ? String(lineKey).toUpperCase() : null;
    this._spotlightSolo = Boolean(soloMode);
    this._spotlightLineIndex = lineIndex || this._spotlightLineIndex || null;
    if (prevActive !== Boolean(this._spotlightLineKey) && this.mode === 'three' && !this._presentationActive) {
      this.rebuildScene();
      return;
    }
    this._applyLineSpotlight();
    this.requestRender();
  }

  setFloatingLabelsVisible(visible) {
    this.showFloatingLabels = Boolean(visible);
    this._applyFloatingLabelsVisibility();
    this.requestRender();
  }

  _computeLabelLodFarFlag() {
    if (this.projectionMode === 'ortho') {
      const effHalfH = (this.orthoHalfH || 14) / Math.max(0.05, this.orthoCamera?.zoom || 1);
      const equivDistM = effHalfH / Math.tan(degToRad(42) * 0.5);
      return this._labelLodFar ? (equivDistM >= 27.0) : (equivDistM >= 28.0);
    }
    let distM = 0;
    if (this.camera && this.controls?.target) {
      const p = this.camera.position;
      const t = this.controls.target;
      distM = Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
    } else if (this.camPosMm && this.camTargetMm) {
      distM = Math.hypot(
        (this.camPosMm.x - this.camTargetMm.x) * MM_TO_M,
        (this.camPosMm.y - this.camTargetMm.y) * MM_TO_M,
        (this.camPosMm.z - this.camTargetMm.z) * MM_TO_M
      );
    }
    return this._labelLodFar ? (distM >= 27.0) : (distM >= 28.0);
  }

  _shouldShowFloatingLabelSprite(sp) {
    if (!sp || this.showFloatingLabels === false || sp.userData?.staticHidden) return false;
    if (!this._labelLodFar) return true;
    if (sp.userData?._lodKeepVisible) return true;
    const pid = sp.userData?._lodPartId;
    if (pid && this.store?.selectedIds?.has(pid)) return true;
    return false;
  }

  _syncFloatingLabelsDistanceLod(force = false) {
    if (this.mode !== 'three' || !this._floatingLabelSprites?.length) return;
    if (this._presentationActive) return;
    const nextFar = this._computeLabelLodFarFlag();
    if (!force && nextFar === this._labelLodFar) return;
    this._labelLodFar = nextFar;
    const sprites = this._floatingLabelSprites;
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      if (!sp) continue;
      sp.visible = this._shouldShowFloatingLabelSprite(sp);
    }
  }

  _applyFloatingLabelsVisibility() {
    if (this.mode !== 'three' || !this.rootGroup) return;
    this._labelLodFar = this._computeLabelLodFarFlag();
    const sprites = [];
    this.rootGroup.traverse((obj) => {
      if (obj.isSprite || obj.userData?.isFloatingLabel) {
        if (!obj.userData?._lodPartId) {
          let cur = obj.parent;
          while (cur && cur !== this.rootGroup) {
            if (cur.userData?.partId) {
              obj.userData._lodPartId = cur.userData.partId;
              break;
            }
            cur = cur.parent;
          }
        }
        obj.visible = this._shouldShowFloatingLabelSprite(obj);
        sprites.push(obj);
      }
    });
    this._floatingLabelSprites = sprites;
  }

  computeLineCinemaProfile(lineKey, lineIndex = null) {
    const b = this.computeLineBoundsMm(lineKey, lineIndex);
    const bSpanX = Number.isFinite(b?.spanX) ? b.spanX : Math.max(3000, Number(b?.span) || 12000);
    const bSpanY = Number.isFinite(b?.spanY) ? b.spanY : Math.max(3000, Number(b?.span) || 12000);
    const allParts = (this.store.factory.parts || []).filter(p => p && p.lineId !== 'line-struct' && p.id !== '__ghost__');
    const normKey = (lineKey && lineKey !== 'ALL') ? String(lineKey).toUpperCase() : null;
    const scoped = normKey
      ? allParts.filter(p => lineIndex?.resolvePartLine?.(p)?.lineKey?.toUpperCase() === normKey)
      : allParts;

    // 0. Xác định tầng (levelId), cao độ sàn thực tế và trần sàn tầng trên (nếu đang hiển thị) để chống cắt mặt phẳng camera.near
    const levels = this.store.factory.levels || [{ id: 'lv-1', elevation: 0 }];
    let lineLevelId = this.store.activeLevelId || levels[0]?.id || 'lv-1';
    if (normKey) {
      const lvCounts = new Map();
      for (const p of scoped) {
        const lid = p.levelId || 'lv-1';
        lvCounts.set(lid, (lvCounts.get(lid) || 0) + 1);
      }
      if (!lvCounts.size && Array.isArray(this.store.factory.floorMarkings)) {
        for (const fm of this.store.factory.floorMarkings) {
          const lk = lineIndex?.markingToLine?.get(fm.id)?.lineKey || '';
          if (lk && lk.toUpperCase() === normKey) {
            const lid = fm.levelId || 'lv-1';
            lvCounts.set(lid, (lvCounts.get(lid) || 0) + 1);
          }
        }
      }
      let bestCnt = -1;
      for (const [lid, cnt] of lvCounts.entries()) {
        if (cnt > bestCnt) {
          bestCnt = cnt;
          lineLevelId = lid;
        }
      }
    } else if (levels.length > 1) {
      let topElev = -Infinity;
      for (const lv of levels) {
        const disp = this.store.getUnexplodedLevelDisplayMode
          ? this.store.getUnexplodedLevelDisplayMode(lv.id)
          : 'full';
        if (disp === 'hidden') continue;
        const elev = this.store.getLevelElevationMm ? this.store.getLevelElevationMm(lv.id) : Number(lv.elevation || 0);
        if (elev > topElev) {
          topElev = elev;
          lineLevelId = lv.id;
        }
      }
    }
    const baseElevMm = this.store.getLevelElevationMm
      ? this.store.getLevelElevationMm(lineLevelId)
      : Number(levels.find(l => l.id === lineLevelId)?.elevation || 0);

    let ceilingClearMm = Infinity;
    if (normKey && levels.length > 1) {
      for (const lv of levels) {
        if (!lv || lv.id === lineLevelId) continue;
        const disp = this.store.getUnexplodedLevelDisplayMode
          ? this.store.getUnexplodedLevelDisplayMode(lv.id)
          : 'full';
        if (disp === 'hidden') continue;
        const upperElev = this.store.getLevelElevationMm ? this.store.getLevelElevationMm(lv.id) : Number(lv.elevation || 0);
        if (upperElev > baseElevMm + 600) {
          const slabBottomMm = upperElev - 240;
          ceilingClearMm = Math.min(ceilingClearMm, slabBottomMm - 540);
        }
      }
    }

    // 1. Xác định trục chính dọc chuyền (Input -> Output)
    const convs = scoped.filter(p =>
      p.shape === 'conveyor' || String(p.assetId || '').startsWith('CNV_') || p.moduleId === 'belt_conveyor_1m'
    );
    const ops = scoped.filter(p =>
      !isCrowdGroupPart(p) && (p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_') || Boolean(p.traits?.operator))
    );
    const core = convs.length ? convs : scoped;

    let cMinX = Infinity, cMaxX = -Infinity, cMinY = Infinity, cMaxY = -Infinity;
    for (const p of core) {
      const r = Math.max((p.l || 1000) * 0.5, (p.w || 600) * 0.5);
      cMinX = Math.min(cMinX, p.x - r);
      cMaxX = Math.max(cMaxX, p.x + r);
      cMinY = Math.min(cMinY, p.y - r);
      cMaxY = Math.max(cMaxY, p.y + r);
    }
    const coreSpanX = Number.isFinite(cMinX) ? Math.max(2000, cMaxX - cMinX) : bSpanX;
    const coreSpanY = Number.isFinite(cMinY) ? Math.max(2000, cMaxY - cMinY) : bSpanY;
    const coreCx = Number.isFinite(cMinX) ? (cMinX + cMaxX) * 0.5 : (b?.cx || 0);
    const coreCy = Number.isFinite(cMinY) ? (cMinY + cMaxY) * 0.5 : (b?.cy || 0);

    let axisU = coreSpanX >= coreSpanY ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const inParts = scoped.filter(p => p.opRole === 'input' || String(p.assetId || '').includes('LOADER'));
    const outParts = scoped.filter(p => p.opRole === 'output' || p.opRole === 'packing' || String(p.assetId || '').includes('UNLOADER'));
    if (inParts.length && outParts.length) {
      const inAvg = {
        x: inParts.reduce((s, p) => s + p.x, 0) / inParts.length,
        y: inParts.reduce((s, p) => s + p.y, 0) / inParts.length
      };
      const outAvg = {
        x: outParts.reduce((s, p) => s + p.x, 0) / outParts.length,
        y: outParts.reduce((s, p) => s + p.y, 0) / outParts.length
      };
      const dx = outAvg.x - inAvg.x;
      const dy = outAvg.y - inAvg.y;
      const d = Math.hypot(dx, dy);
      if (d > 1400) {
        axisU = { x: dx / d, y: dy / d };
      }
    }

    // 2. Xác định chính xác hướng MẶT TRƯỚC của dàn OP: faceDir = (-sin(rot), cos(rot))
    // Camera đặt về phía +frontV sẽ luôn nhìn chéo từ trên cao vào ĐÚNG MẶT TRƯỚC OP + sản phẩm trên chuyền!
    let sumFx = 0, sumFy = 0;
    let posSideCnt = 0, negSideCnt = 0;
    const perp = { x: -axisU.y, y: axisU.x };
    for (const op of ops) {
      const th = degToRad(op.rotDeg || 0);
      const fx = -Math.sin(th);
      const fy = Math.cos(th);
      sumFx += fx;
      sumFy += fy;
      const pDot = fx * perp.x + fy * perp.y;
      if (pDot > 0.25) posSideCnt++;
      else if (pDot < -0.25) negSideCnt++;
    }

    let frontV;
    const sumMag = Math.hypot(sumFx, sumFy);
    const perpDot = sumFx * perp.x + sumFy * perp.y;
    if (Math.abs(perpDot) > 0.18) {
      frontV = perpDot >= 0 ? { ...perp } : { x: -perp.x, y: -perp.y };
    } else if (sumMag > 0.25) {
      frontV = { x: sumFx / sumMag, y: sumFy / sumMag };
    } else {
      frontV = { ...perp };
    }

    const lineLen = Math.max(4500, Math.abs(axisU.x) * coreSpanX + Math.abs(axisU.y) * coreSpanY);
    const lineDepth = Math.max(2600, Math.abs(frontV.x) * bSpanX + Math.abs(frontV.y) * bSpanY);
    const bothSides = posSideCnt > 0 && negSideCnt > 0;

    return {
      bounds: b,
      levelId: lineLevelId,
      baseElevMm,
      ceilingClearMm,
      cx: coreCx,
      cy: coreCy,
      cz: baseElevMm + 950,
      axisU,
      frontV,
      lineLen,
      lineDepth,
      bothSides,
      opCount: ops.length
    };
  }

  getWalkColliders(padM = 0.36) {
    const activeLvId = this.store.activeLevelId || 'lv-1';
    const isLvShown = (lvId) => (typeof this.store.isLevelShown === 'function' ? this.store.isLevelShown(lvId) : lvId === activeLvId);
    const getLvElevMm = (lvId) => (typeof this.store.getLevelElevationMm === 'function' ? (this.store.getLevelElevationMm(lvId) || 0) : 0);
    const allParts = this.store.factory?.parts || [];
    const levelsArr = this.store.factory?.levels || [];
    const boxes = [];
    const wallSegs = [];

    const pushRotatedBox = (cx, cz, ux, uz, vx, vz, hl, hw, minY, maxY, partId = null, isDynamicContainer = false) => {
      const ex = Math.abs(ux) * hl + Math.abs(vx) * hw;
      const ez = Math.abs(uz) * hl + Math.abs(vz) * hw;
      boxes.push({
        cx,
        cz,
        ux,
        uz,
        vx,
        vz,
        hl,
        hw,
        minX: cx - ex,
        maxX: cx + ex,
        minZ: cz - ez,
        maxZ: cz + ez,
        minY,
        maxY,
        partId,
        isDynamicContainer
      });
    };

    const shownLevelIds = new Set([activeLvId]);
    for (const lv of levelsArr) {
      if (lv?.id && isLvShown(lv.id)) shownLevelIds.add(lv.id);
    }

    for (const p of allParts) {
      if (!p || p.id === '__ghost__') continue;
      const pLvId = p.levelId || 'lv-1';
      if (isTrashChutePart(p)) {
        // Ống xả rác đa tầng: chỉ đóng hộp cho thùng hứng & đoạn ống thấp (< 1.90m) trên mỗi tầng đang hiển thị
        for (const sLvId of shownLevelIds) {
          const sElevMm = getLvElevMm(sLvId);
          const chuteBoxes = getTrashChuteFloorFootprintBoxesM(p, sElevMm, 1.90, levelsArr);
          for (const cb of chuteBoxes) {
            pushRotatedBox(
              cb.cx,
              cb.cz,
              cb.ux,
              cb.uz,
              cb.vx,
              cb.vz,
              cb.hl + padM,
              cb.hw + padM,
              cb.minY,
              cb.maxY,
              p.id,
              false
            );
          }
        }
        continue;
      }
      if (!isLvShown(pLvId) && pLvId !== activeLvId) continue;
      const lvElevMm = getLvElevMm(pLvId);
      if (isStairPart(p) || isRailingPart(p) || isPartitionPart(p)) {
        const segs = getBarrierWallSegmentsWorldM(p, lvElevMm);
        for (const seg of segs) {
          wallSegs.push({
            x1: seg.x1,
            z1: seg.z1,
            x2: seg.x2,
            z2: seg.z2,
            r: (seg.halfThk || 0.05) + (seg.isStairRail ? padM * 0.65 : padM),
            minY: seg.minY,
            maxY: seg.maxY,
            isStairRail: Boolean(seg.isStairRail),
            partId: p.id
          });
        }
        continue;
      }
      // Bỏ qua cửa đi xuyên qua, cửa sổ gắn tường, ghim định vị, đoàn người và xe chạy động (xử lý bằng tọa độ sống)
      const aid = String(p.assetId || '');
      if (
        isDoorPassThroughPart(p) ||
        p.shape === 'window' ||
        isCrowdGroupPart(p) ||
        isWaypointPinPart(p) ||
        aid.startsWith('PRD_') ||
        (aid.startsWith('JIG_') && !aid.includes('LIFTER') && !aid.includes('INVERTER'))
      ) {
        continue;
      }
      if (isVehicleCapablePart(p) && !isStaticParkedVehiclePart(p)) {
        continue;
      }
      const baseZ = Number(p.z || 0);
      const hMm = Number(p.h || 800);
      if (baseZ >= 1900 || hMm < 140) continue; // Bỏ qua vật treo cao trên đầu hoặc thảm sát sàn
      const hl = Math.max(0.05, (Number(p.l || 800) * 0.5) * MM_TO_M) + padM;
      const hw = Math.max(0.05, (Number(p.w || 600) * 0.5) * MM_TO_M) + padM;
      const r = degToRad(p.rotDeg || 0);
      const ux = Math.cos(r);
      const uz = Math.sin(r);
      const vx = -Math.sin(r);
      const vz = Math.cos(r);
      const cx = (Number(p.x) || 0) * MM_TO_M;
      const cz = (Number(p.y) || 0) * MM_TO_M;
      const minY = (lvElevMm + baseZ) * MM_TO_M;
      const maxY = minY + hMm * MM_TO_M;
      const isDynCnt = isPalletLikePart(p) || aid.startsWith('CNT_') || aid === 'STR_AGV_RACK_01' || Boolean(p.flowLabel && (aid.startsWith('STN_') || aid.startsWith('STR_')));
      pushRotatedBox(cx, cz, ux, uz, vx, vz, hl, hw, minY, maxY, p.id, isDynCnt);
    }

    const rawWallsByLv = new Map();
    for (const path of this.store.factory.paths || []) {
      if (!path || path.kind !== 'wall') continue;
      const wLvId = path.levelId || 'lv-1';
      if (!isLvShown(wLvId) && wLvId !== activeLvId) continue;
      const lvElevM = getLvElevMm(wLvId) * MM_TO_M;
      const lvObj = levelsArr.find(l => l && l.id === wLvId);
      const lvHM = Math.max(0.5, Number(path.height || lvObj?.height || 3600) * MM_TO_M);
      const pts = path.points || [];
      const halfThick = Math.max(0.08, (Number(path.width || 160) * 0.5) * MM_TO_M) + padM;
      let arr = rawWallsByLv.get(wLvId);
      if (!arr) {
        arr = [];
        rawWallsByLv.set(wLvId, arr);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        arr.push({
          x1: pts[i].x * MM_TO_M,
          z1: pts[i].y * MM_TO_M,
          x2: pts[i + 1].x * MM_TO_M,
          z2: pts[i + 1].y * MM_TO_M,
          r: halfThick,
          minY: lvElevM,
          maxY: lvElevM + lvHM,
          isStairRail: false
        });
      }
    }
    for (const [wLvId, rawSegs] of rawWallsByLv.entries()) {
      const carved = subtractDoorOpeningsFromWallSegments(rawSegs, allParts, wLvId, getLvElevMm(wLvId));
      for (const s of carved) wallSegs.push(s);
    }
    return { boxes, wallSegs, padM };
  }

  _ensureFpsWorkerRig() {
    if (this.fpsWorkerRig || this.mode !== 'three' || !this.THREE) return this.fpsWorkerRig;
    const THREE = this.THREE;

    const pbrTex = getStudioPbrTextures(THREE);
    const esdCoatMat = new THREE.MeshStandardMaterial({
      color: 0x56a8e8,
      map: pbrTex.esdCoatBlueMap || null,
      roughness: 0.64,
      metalness: 0.04
    });
    const esdCollarMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.55, metalness: 0.04 });
    const esdStripeMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5, metalness: 0.08 });
    const cuffMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.08 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.06 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78, metalness: 0.04 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6, metalness: 0.12 });
    const padBodyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.38, metalness: 0.35 });

    // Màn hình bảng kiểm tra ESD cầm tay (CanvasTexture sắc nét)
    let screenMat;
    if (typeof document !== 'undefined') {
      const cvs = document.createElement('canvas');
      cvs.width = 256;
      cvs.height = 320;
      const ctx = cvs.getContext('2d');
      ctx.fillStyle = '#071121';
      ctx.fillRect(0, 0, 256, 320);
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(14, 16, 228, 30);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText('LINE CHECK · ESD', 24, 37);
      // Các thanh tiến độ xanh ngọc / xanh dương mô phỏng MES tablet
      const bars = [
        { y: 74, w: 186, c: '#34d399', lbl: 'C.T OK' },
        { y: 124, w: 162, c: '#38bdf8', lbl: 'UPH LIVE' },
        { y: 174, w: 204, c: '#22d3ee', lbl: 'YIELD 100%' }
      ];
      for (const b of bars) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.fillText(b.lbl, 16, b.y);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(16, b.y + 8, 224, 14);
        ctx.fillStyle = b.c;
        ctx.fillRect(16, b.y + 8, b.w, 14);
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(16, 226, 224, 74);
      ctx.fillStyle = '#34d399';
      ctx.beginPath(); ctx.arc(36, 250, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillText('5S INSPECTOR', 52, 255);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText('WASD · MOUSE LOOK', 26, 282);
      const tex = new THREE.CanvasTexture(cvs);
      tex.colorSpace = THREE.SRGBColorSpace;
      screenMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0x0c4a6e,
        emissiveMap: tex,
        emissiveIntensity: 0.72,
        roughness: 0.25,
        metalness: 0.1
      });
    } else {
      screenMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.5 });
    }

    // 1. Thân người + Vai + Đôi chân bước trên sàn (nhìn thấy khi cúi đầu nhìn xuống!)
    const bodyGroup = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.19), esdCoatMat);
    torso.position.set(0, 1.12, 0.08); // Lùi nhẹ sau mắt 8cm để không che tầm nhìn thẳng
    bodyGroup.add(torso);

    const zipStripe = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.48, 0.015), esdCollarMat);
    zipStripe.position.set(0, 1.12, -0.02);
    bodyGroup.add(zipStripe);

    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.042, 0.014), esdStripeMat);
    badge.position.set(-0.095, 1.24, -0.02);
    bodyGroup.add(badge);

    // Hai vai áo ESD hai bên
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), esdCoatMat);
      shoulder.position.set(side * 0.21, 1.32, 0.06);
      bodyGroup.add(shoulder);
    }

    const mkLeg = (xOff) => {
      const pivot = new THREE.Group();
      pivot.position.set(xOff, 0.85, 0.07);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.052, 0.76, 12), pantsMat);
      leg.position.set(0, -0.39, 0);
      pivot.add(leg);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.085, 0.24), shoeMat);
      shoe.position.set(0, -0.80, -0.045);
      pivot.add(shoe);
      return pivot;
    };
    const leftLeg = mkLeg(-0.105);
    const rightLeg = mkLeg(0.105);
    bodyGroup.add(leftLeg, rightLeg);

    // 2. Đôi tay công nhân góc nhìn thứ nhất (căn đúng FOV 42° để thấy rõ 2 ống tay ESD xanh + găng tay + bảng kiểm tra!)
    const handsGroup = new THREE.Group();

    const leftArm = new THREE.Group();
    leftArm.position.set(-0.215, -0.145, -0.36);
    const lSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.30, 14), esdCoatMat);
    lSleeve.rotation.set(Math.PI * 0.45, 0, -0.22);
    lSleeve.position.set(-0.025, -0.025, 0.065);
    leftArm.add(lSleeve);
    const lCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.037, 0.030, 14), cuffMat);
    lCuff.rotation.set(Math.PI * 0.45, 0, -0.22);
    lCuff.position.set(0.008, -0.004, -0.075);
    leftArm.add(lCuff);
    const lHand = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.030, 0.082), gloveMat);
    lHand.position.set(0.024, 0.002, -0.128);
    lHand.rotation.set(0.14, 0.22, -0.12);
    leftArm.add(lHand);
    const lThumb = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.018, 0.048), gloveMat);
    lThumb.position.set(0.054, 0.010, -0.114);
    lThumb.rotation.set(0.1, -0.38, 0);
    leftArm.add(lThumb);
    handsGroup.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.22, -0.142, -0.37);
    const rSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.30, 14), esdCoatMat);
    rSleeve.rotation.set(Math.PI * 0.45, 0, 0.22);
    rSleeve.position.set(0.025, -0.025, 0.065);
    rightArm.add(rSleeve);
    const rCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.037, 0.030, 14), cuffMat);
    rCuff.rotation.set(Math.PI * 0.45, 0, 0.22);
    rCuff.position.set(-0.008, -0.004, -0.075);
    rightArm.add(rCuff);
    const rHand = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.032, 0.082), gloveMat);
    rHand.position.set(-0.024, 0.002, -0.128);
    rHand.rotation.set(0.12, -0.24, 0.14);
    rightArm.add(rHand);

    // Bảng kiểm tra ESD siêu mỏng đặt gọn trên tay phải ở mép dưới-phải
    const padGroup = new THREE.Group();
    padGroup.position.set(-0.042, 0.030, -0.150);
    padGroup.rotation.set(-0.46, -0.34, 0.12);
    const padBody = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.136, 0.009), padBodyMat);
    padGroup.add(padBody);
    const padScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.092, 0.122), screenMat);
    padScreen.position.set(0, 0, 0.0055);
    padGroup.add(padScreen);
    rightArm.add(padGroup);
    handsGroup.add(rightArm);

    this.fpsWorkerGroup.add(bodyGroup, handsGroup);
    this.fpsWorkerGroup.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });

    this.fpsWorkerRig = {
      bodyGroup,
      handsGroup,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      leftArmBase: leftArm.position.clone(),
      rightArmBase: rightArm.position.clone()
    };
    return this.fpsWorkerRig;
  }

  setFpsWalkActive(active) {
    this._fpsWalkActive = Boolean(active);
    if (this.mode !== 'three') return;
    if (this._fpsWalkActive) {
      this._ensureFpsWorkerRig();
      if (this.perspCamera) {
        this.perspCamera.near = 0.05;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.fpsWorkerGroup) this.fpsWorkerGroup.visible = true;
    } else {
      if (this.fpsWorkerGroup) this.fpsWorkerGroup.visible = false;
      if (this.perspCamera) {
        this.perspCamera.near = 0.25;
        this.perspCamera.updateProjectionMatrix();
      }
    }
    this.requestRender();
  }

  updateFpsWorkerPose(eyePosM, yawRad, pitchRad, stepPhase = 0, moveFactor = 0, idleClockSec = 0, floorYM = 0) {
    if (this.mode !== 'three' || !this._fpsWalkActive || !this.camera) return;
    const rig = this._ensureFpsWorkerRig();
    if (!rig) return;

    // 1. Thân và chân công nhân đứng đúng trên mặt sàn theo hướng quay yaw
    rig.bodyGroup.position.set(eyePosM.x, floorYM, eyePosM.z);
    rig.bodyGroup.rotation.set(0, yawRad, 0);
    const legSwing = Math.sin(stepPhase) * 0.34 * moveFactor;
    rig.leftLeg.rotation.x = legSwing;
    rig.rightLeg.rotation.x = -legSwing;

    // 2. Đôi tay FPS đi theo camera kèm nhịp thở nhẹ & đung đưa êm khi bước
    rig.handsGroup.position.copy(this.camera.position);
    rig.handsGroup.quaternion.copy(this.camera.quaternion);
    const breathe = Math.sin(idleClockSec * 1.45) * 0.0035;
    const strideY = Math.abs(Math.sin(stepPhase)) * 0.012 * moveFactor;
    const strideZ = Math.sin(stepPhase) * 0.018 * moveFactor;

    rig.leftArm.position.set(
      rig.leftArmBase.x,
      rig.leftArmBase.y + breathe - strideY * 0.7,
      rig.leftArmBase.z - strideZ
    );
    rig.leftArm.rotation.x = Math.sin(stepPhase) * 0.08 * moveFactor;

    rig.rightArm.position.set(
      rig.rightArmBase.x,
      rig.rightArmBase.y + breathe * 0.85 - strideY * 0.5,
      rig.rightArmBase.z + strideZ * 0.55
    );
    rig.rightArm.rotation.x = -Math.sin(stepPhase) * 0.045 * moveFactor;
  }

  _applyLineSpotlight() {
    if (this.mode !== 'three' || !this.partGroups) return;
    const focusKey = this._spotlightLineKey;
    const solo = this._spotlightSolo;
    const lineIdx = this._spotlightLineIndex;

    for (const [partId, entry] of this.partGroups.entries()) {
      const grp = entry?.group || entry;
      const part = entry?.part || (this.store?.getPart ? this.store.getPart(partId) : (this.store.factory.parts || []).find(p => p.id === partId));
      if (!part || !grp) continue;
      const isVeh = part.shape === 'forklift' || String(part.assetId || '').startsWith('VEH_');
      const partLine = lineIdx?.resolvePartLine?.(part)?.lineKey?.toUpperCase() || '';
      const isFocused = !focusKey || partLine === focusKey || (isVeh && !solo);

      if (!focusKey) {
        grp.visible = true;
        this._restoreGroupDim(grp);
      } else if (isFocused) {
        grp.visible = true;
        this._restoreGroupDim(grp);
      } else if (solo) {
        grp.visible = false;
      } else {
        grp.visible = true;
        this._dimGroup(grp, 0.22);
      }
    }
  }

  _dimGroup(grp, opacityVal = 0.22) {
    grp.traverse?.((obj) => {
      if (!obj.isMesh || !obj.material) return;
      if (!this._dimmedOriginals.has(obj)) {
        const trueOrig = this._dimmedMatCache?.get(obj)?.orig || obj.material;
        this._dimmedOriginals.set(obj, trueOrig);
        const cloneMat = (m) => {
          const c = m.clone();
          c.userData = { ...(c.userData || {}), _sharedCached: false };
          c.transparent = true;
          c.opacity = Math.min(c.opacity ?? 1, opacityVal);
          c.depthWrite = false;
          this._dimmedClones?.add(c);
          return c;
        };
        obj.material = Array.isArray(trueOrig) ? trueOrig.map(cloneMat) : cloneMat(trueOrig);
      }
    });
  }

  _restoreGroupDim(grp) {
    grp.traverse?.((obj) => {
      if (!obj.isMesh) return;
      if (this._dimmedOriginals.has(obj)) {
        const orig = this._dimmedOriginals.get(obj);
        const cur = obj.material;
        const pickerRec = this._dimmedMatCache?.get(obj);
        obj.material = orig;
        this._dimmedOriginals.delete(obj);
        const safeDispose = (m, idx) => {
          if (!m || m.userData?._sharedCached === true) return;
          const origRef = Array.isArray(orig) ? orig[idx] : orig;
          if (m === origRef) return;
          if (pickerRec) {
            const pRef = Array.isArray(pickerRec.clone) ? pickerRec.clone[idx] : pickerRec.clone;
            if (m === pRef) return;
          }
          this._dimmedClones?.delete(m);
          m.dispose?.();
        };
        if (Array.isArray(cur)) {
          cur.forEach((m, i) => safeDispose(m, i));
        } else if (cur) {
          safeDispose(cur, 0);
        }
      }
    });
  }

  /**
   * Điều chỉnh độ mờ mượt 60 FPS từ 0.00..1.00 cho cả tầng/xưởng mà KHÔNG tạo/hủy lại Material hay rebuild cảnh
   */
  _setLevelPickerOpacityFast(grp, factor = 1.0, opts = {}) {
    if (!grp) return;
    const clamped = Math.max(0.0, Math.min(1.0, Number.isFinite(factor) ? factor : 1.0));
    const skipWs = Boolean(opts.skipWorkshopSubgroups);
    const ud = grp.userData || (grp.userData = {});
    if (!opts.force && ud._lastFastSkipWs === skipWs && typeof ud._lastFastOp === 'number' && Math.abs(ud._lastFastOp - clamped) < 0.002) {
      return;
    }
    ud._lastFastOp = clamped;
    ud._lastFastSkipWs = skipWs;
    if (!skipWs) {
      if (clamped <= 0.006) {
        grp.visible = false;
        return;
      }
      grp.visible = true;
    } else {
      grp.visible = true;
      for (const ch of grp.children || []) {
        if (!ch.userData?.workshopId && !ch.userData?.partId) {
          ch.visible = clamped > 0.006;
        }
      }
      if (clamped <= 0.006) return;
    }

    if (!this._dimmedScopePool) this._dimmedScopePool = new Map();
    const scopePrefix = `${grp.uuid || 'g'}|`;
    let scopeMats = ud._dimmedScopeMats;
    if (!scopeMats) {
      scopeMats = new Set();
      ud._dimmedScopeMats = scopeMats;
    }

    // Lối nhanh O(M) khi các mesh trong nhóm đã gắn vật liệu mờ dùng chung và vẫn đang ở dải mờ (0.006..0.992)
    if (!opts.force && clamped < 0.992 && ud._dimmedApplied && scopeMats.size > 0) {
      for (const cm of scopeMats) {
        const baseOp = cm.userData?.baseOpacity ?? 1.0;
        cm.opacity = baseOp * clamped;
      }
      return;
    }

    const getPooledClone = (m) => {
      if (!m) return m;
      const key = `${scopePrefix}${m.uuid}`;
      let c = this._dimmedScopePool.get(key);
      if (!c) {
        c = m.clone();
        c.userData = { ...(c.userData || {}), _sharedCached: false, _dimmedPooled: true, baseOpacity: m.opacity ?? 1.0 };
        c.transparent = true;
        c.depthWrite = false;
        this._dimmedScopePool.set(key, c);
        this._dimmedClones?.add(c);
      }
      scopeMats.add(c);
      return c;
    };

    const applyToNode = (obj) => {
      if (skipWs && obj !== grp && obj.userData?.workshopId) return;
      const isRenderable = Boolean((obj.isMesh || obj.isLine || obj.isLineSegments || obj.isSprite) && obj.material);
      if (isRenderable && !this._dimmedOriginals.has(obj)) {
        let rec = this._dimmedMatCache.get(obj);
        if (clamped >= 0.992) {
          if (rec) {
            if (obj.material !== rec.orig) obj.material = rec.orig;
            if (obj.isMesh) obj.castShadow = rec.origCastShadow;
          }
        } else {
          if (!rec) {
            const orig = obj.material;
            const origCastShadow = Boolean(obj.castShadow);
            const clone = Array.isArray(orig) ? orig.map(getPooledClone) : getPooledClone(orig);
            rec = { orig, clone, origCastShadow };
            this._dimmedMatCache.set(obj, rec);
          } else {
            if (Array.isArray(rec.clone)) rec.clone.forEach(cm => cm && scopeMats.add(cm));
            else if (rec.clone) scopeMats.add(rec.clone);
          }
          if (obj.material !== rec.clone) obj.material = rec.clone;
          if (obj.isMesh) obj.castShadow = rec.origCastShadow && clamped >= 0.55;
        }
      }
      const kids = obj.children;
      if (kids?.length) {
        for (let i = 0; i < kids.length; i++) applyToNode(kids[i]);
      }
    };
    applyToNode(grp);
    if (clamped < 0.992) {
      for (const cm of scopeMats) {
        const baseOp = cm.userData?.baseOpacity ?? 1.0;
        cm.opacity = baseOp * clamped;
      }
      ud._dimmedApplied = true;
    } else {
      ud._dimmedApplied = false;
    }
  }

  _releaseAllPickerOpacityCaches() {
    if (!this.levelLayerGroups) return;
    for (const [lvId, grp] of this.levelLayerGroups.entries()) {
      const lvMode = this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : 'full';
      if (lvMode !== 'full') continue;
      if (grp?.userData) grp.userData._dimmedApplied = false;
      grp.traverse?.((obj) => {
        if (obj?.userData && obj.userData._dimmedApplied) obj.userData._dimmedApplied = false;
        const rec = this._dimmedMatCache.get(obj);
        if (rec) {
          if (obj.material === rec.clone) obj.material = rec.orig;
          if (obj.isMesh) obj.castShadow = rec.origCastShadow;
        }
      });
    }
  }

  setArchDrawActive(active = false) {
    const next = Boolean(active);
    if (Boolean(this._archDrawActive) === next) return;
    this._archDrawActive = next;
    if (this.mode === 'three') {
      this._syncActiveFloorGuides();
      this.requestRender();
    }
  }

  setCrowdSimActive(active = false) {
    this._crowdSimActive = Boolean(active);
  }

  _syncActiveFloorGuides() {
    const THREE = this.THREE;
    if (!THREE || !this.rootGroup || !this.store) return;
    if (!this.activeFloorGuideGroup) {
      this.activeFloorGuideGroup = new THREE.Group();
      this.activeFloorGuideGroup.name = 'active_floor_guide_group';
      this.rootGroup.add(this.activeFloorGuideGroup);
    } else {
      this._disposeOverlayGroup(this.activeFloorGuideGroup);
      if (this.activeFloorGuideGroup.parent !== this.rootGroup) {
        this.rootGroup.add(this.activeFloorGuideGroup);
      }
    }
    if (this.upperAnchorGroup) {
      this._disposeOverlayGroup(this.upperAnchorGroup);
      this.upperAnchorGroup.visible = false;
    }

    if (this.store.floorPickerOpen) {
      this.activeFloorGuideGroup.visible = false;
      return;
    }
    this.activeFloorGuideGroup.visible = true;

    const fac = this.store.factory;
    const W = fac.meta.width * MM_TO_M;
    const D = fac.meta.depth * MM_TO_M;
    const themePal = this._getThemePalette();
    const lightTheme = themePal.isLight;
    const activeLvId = this.store.activeLevelId || 'lv-1';
    const activeRealElevMm = this.store.getLevelRealElevationMm
      ? this.store.getLevelRealElevationMm(activeLvId)
      : this.store.getLevelElevationMm(activeLvId);
    const activeRealY = activeRealElevMm * MM_TO_M + 0.008;

    if (this.showFloorGrid && !this._presentationActive && this.store.isLayerVisible('0_GRID_AXIS')) {
      const pts = [];
      const sx = fac.meta.gridStepX * MM_TO_M;
      const sy = fac.meta.gridStepY * MM_TO_M;
      for (let x = 0; x <= W + 0.01; x += sx) {
        pts.push(new THREE.Vector3(x, activeRealY, 0), new THREE.Vector3(x, activeRealY, D));
      }
      for (let z = 0; z <= D + 0.01; z += sy) {
        pts.push(new THREE.Vector3(0, activeRealY, z), new THREE.Vector3(W, activeRealY, z));
      }
      const gridGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const gridLine = new THREE.LineSegments(
        gridGeo,
        new THREE.LineBasicMaterial({
          color: themePal.gridHex,
          transparent: true,
          opacity: lightTheme ? 0.28 : 0.34
        })
      );
      this.activeFloorGuideGroup.add(gridLine);
    }
    const expMm = this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(activeLvId) : 0;
    this.activeFloorGuideGroup.position.y = expMm * MM_TO_M;

    const hasSlabsOnActiveLv = Array.isArray(fac.slabs) && fac.slabs.some(s => s && (s.levelId || 'lv-1') === activeLvId);
    if (activeRealElevMm > 50 && !this._presentationActive && (this._archDrawActive || !hasSlabsOnActiveLv)) {
      if (this.upperAnchorGroup) this.upperAnchorGroup.visible = true;
      this._rebuildUpperFloorAnchorGuides(activeLvId, activeRealElevMm * MM_TO_M);
    }
  }

  /**
   * Dựng khung gióng đỉnh tường & các chốt điểm neo góc (CAD Corner Anchor Pins) chiếu từ tầng dưới lên mặt phẳng tầng trên
   * giúp vẽ/chỉnh sàn gác lửng hoặc tường tầng trên luôn có điểm tựa rõ nét, không bao giờ lơ lửng
   */
  _rebuildUpperFloorAnchorGuides(activeLvId, activeRealYM) {
    if (!this.upperAnchorGroup || !this.THREE || !this.store?.getStructuralAnchorsForLevel) return;
    this._disposeOverlayGroup(this.upperAnchorGroup);
    const THREE = this.THREE;
    const anchors = this.store.getStructuralAnchorsForLevel(activeLvId);
    const lowerSegs = (anchors.segments || []).filter(s => s.fromLower);
    const lowerPts = (anchors.points || []).filter(p => p.fromLower || p.hasLowerAnchor);
    const lowerRects = (anchors.rects || []).filter(r => r.fromLower);

    // Bổ sung toàn bộ đoạn tường (kể cả tường xiên & đỉnh giữa) từ tầng dưới để xếp chồng tường chuẩn đồng trục
    const activeElevMm = this.store.getLevelRealElevationMm
      ? this.store.getLevelRealElevationMm(activeLvId)
      : (this.store.getLevelElevationMm ? this.store.getLevelElevationMm(activeLvId) : 0);
    const lowerWallSegs = [];
    for (const p of this.store.factory?.paths || []) {
      if (!p || p.kind !== 'wall' || !Array.isArray(p.points) || p.points.length < 2) continue;
      const pLvId = p.levelId || 'lv-1';
      if (pLvId === activeLvId) continue;
      const pElev = this.store.getLevelRealElevationMm
        ? this.store.getLevelRealElevationMm(pLvId)
        : (this.store.getLevelElevationMm ? this.store.getLevelElevationMm(pLvId) : 0);
      if (pElev >= activeElevMm - 50) continue;
      for (let i = 0; i < p.points.length - 1; i++) {
        const a = p.points[i], b = p.points[i + 1];
        if (a && b && Math.hypot(b.x - a.x, b.y - a.y) >= 20) {
          lowerWallSegs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
        }
      }
    }
    if (!lowerSegs.length && !lowerWallSegs.length && !lowerPts.length && !lowerRects.length) return;

    const expY = (this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(activeLvId) : 0) * MM_TO_M;
    const yPlane = activeRealYM + expY + 0.011;

    const dashPts = [];
    for (const seg of [...lowerSegs, ...lowerWallSegs]) {
      dashPts.push(
        new THREE.Vector3(seg.ax * MM_TO_M, yPlane, seg.ay * MM_TO_M),
        new THREE.Vector3(seg.bx * MM_TO_M, yPlane, seg.by * MM_TO_M)
      );
    }
    for (const r of lowerRects) {
      const x0 = r.x * MM_TO_M, z0 = r.y * MM_TO_M;
      const x1 = (r.x + r.w) * MM_TO_M, z1 = (r.y + r.d) * MM_TO_M;
      dashPts.push(
        new THREE.Vector3(x0, yPlane, z0), new THREE.Vector3(x1, yPlane, z0),
        new THREE.Vector3(x1, yPlane, z0), new THREE.Vector3(x1, yPlane, z1),
        new THREE.Vector3(x1, yPlane, z1), new THREE.Vector3(x0, yPlane, z1),
        new THREE.Vector3(x0, yPlane, z1), new THREE.Vector3(x0, yPlane, z0)
      );
    }
    if (dashPts.length) {
      const lGeo = new THREE.BufferGeometry().setFromPoints(dashPts);
      const lMat = new THREE.LineDashedMaterial({
        color: 0x06b6d4,
        dashSize: 0.36,
        gapSize: 0.22,
        transparent: true,
        opacity: 0.62,
        depthWrite: false
      });
      const lineSegs = new THREE.LineSegments(lGeo, lMat);
      lineSegs.computeLineDistances();
      lineSegs.renderOrder = 14;
      this.upperAnchorGroup.add(lineSegs);
    }

    // Chốt neo góc CAD hình thoi xanh ngọc tại mọi góc tường / góc sàn / đầu cột tầng dưới
    const pinOuterMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
      depthTest: false
    });
    const pinCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      depthTest: false
    });
    for (const pt of lowerPts) {
      const px = pt.x * MM_TO_M;
      const pz = pt.y * MM_TO_M;
      const diamond = new THREE.Mesh(this.unitBox, pinOuterMat);
      diamond.scale.set(0.30, 0.020, 0.30);
      diamond.rotation.y = Math.PI * 0.25;
      diamond.position.set(px, yPlane + 0.008, pz);
      diamond.renderOrder = 22;
      this.upperAnchorGroup.add(diamond);

      const core = new THREE.Mesh(this.unitBox, pinCoreMat);
      core.scale.set(0.13, 0.026, 0.13);
      core.rotation.y = Math.PI * 0.25;
      core.position.set(px, yPlane + 0.012, pz);
      core.renderOrder = 23;
      this.upperAnchorGroup.add(core);
    }
  }

  /**
   * Ký hiệu bắt điểm CAD OSNAP trực quan tại điểm bắt dính:
   * - corner: □ Hình vuông xanh lá (xanh ngọc nếu chiếu từ tầng dưới)
   * - midpoint: △ Tam giác vàng hổ phách
   * - perp / edge: ⊥ Góc vuông xanh dương (T-junction)
   * - intersection: × Chữ thập hồng cánh sen
   * - otrack: ◇ Hình thoi xanh ngọc (gióng suy luận góc xa)
   */
  setActiveSnapAnchorHighlight(anchorPtMm = null, elevMm = 0, snapKind = 'corner') {
    if (!this.snapAnchorRingGroup || !this.THREE) return;
    this._disposeOverlayGroup(this.snapAnchorRingGroup);
    if (!anchorPtMm) {
      this.requestRender();
      return;
    }
    const THREE = this.THREE;
    const y = elevMm * MM_TO_M + 0.042;
    const x = anchorPtMm.x * MM_TO_M;
    const z = anchorPtMm.z * MM_TO_M;
    const kind = String(snapKind || anchorPtMm.kind || 'corner');
    const isLower = Boolean(anchorPtMm.fromLower);

    const colHex =
      kind === 'midpoint' ? 0xf59e0b :
      kind === 'intersection' ? 0xec4899 :
      (kind === 'perp' || kind === 'edge') ? 0x0ea5e9 :
      kind === 'otrack' ? 0x34d399 :
      (isLower ? 0x06b6d4 : 0x10b981);

    const lineMat = new THREE.LineBasicMaterial({
      color: colHex,
      transparent: true,
      opacity: 0.98,
      depthTest: false
    });
    const r = 0.24;
    const pts = [];

    if (kind === 'midpoint') {
      // △ Tam giác đều trung điểm
      const p0 = new THREE.Vector3(x, y, z - r * 1.15);
      const p1 = new THREE.Vector3(x + r * 1.05, y, z + r * 0.85);
      const p2 = new THREE.Vector3(x - r * 1.05, y, z + r * 0.85);
      pts.push(p0, p1, p1, p2, p2, p0);
    } else if (kind === 'intersection') {
      // × Giao điểm 2 bức tường
      pts.push(
        new THREE.Vector3(x - r, y, z - r), new THREE.Vector3(x + r, y, z + r),
        new THREE.Vector3(x + r, y, z - r), new THREE.Vector3(x - r, y, z + r)
      );
    } else if (kind === 'perp' || kind === 'edge') {
      // ⊥ Chân vuông góc chữ T
      pts.push(
        new THREE.Vector3(x - r, y, z + r * 0.65), new THREE.Vector3(x + r, y, z + r * 0.65),
        new THREE.Vector3(x, y, z + r * 0.65), new THREE.Vector3(x, y, z - r),
        new THREE.Vector3(x, y, z + r * 0.15), new THREE.Vector3(x + r * 0.45, y, z + r * 0.15),
        new THREE.Vector3(x + r * 0.45, y, z + r * 0.15), new THREE.Vector3(x + r * 0.45, y, z + r * 0.65)
      );
    } else if (kind === 'otrack') {
      // ◇ Hình thoi gióng góc OTRACK
      const p0 = new THREE.Vector3(x, y, z - r * 1.1);
      const p1 = new THREE.Vector3(x + r * 1.1, y, z);
      const p2 = new THREE.Vector3(x, y, z + r * 1.1);
      const p3 = new THREE.Vector3(x - r * 1.1, y, z);
      pts.push(p0, p1, p1, p2, p2, p3, p3, p0);
    } else {
      // □ Hình vuông góc tường / đỉnh mút
      const p0 = new THREE.Vector3(x - r, y, z - r);
      const p1 = new THREE.Vector3(x + r, y, z - r);
      const p2 = new THREE.Vector3(x + r, y, z + r);
      const p3 = new THREE.Vector3(x - r, y, z + r);
      pts.push(p0, p1, p1, p2, p2, p3, p3, p0);
    }

    const glyphGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const glyph = new THREE.LineSegments(glyphGeo, lineMat);
    glyph.renderOrder = 29;
    glyph.raycast = () => {};
    this.snapAnchorRingGroup.add(glyph);

    const core = new THREE.Mesh(
      this.unitBox,
      new THREE.MeshBasicMaterial({ color: colHex, depthTest: false })
    );
    core.scale.set(0.11, 0.03, 0.11);
    core.position.set(x, y + 0.004, z);
    core.renderOrder = 30;
    core.raycast = () => {};
    this.snapAnchorRingGroup.add(core);
    this.requestRender();
  }

  // ========================================================================
  // CHẾ ĐỘ TÁCH LỚP & CHỌN TẦNG 3D TƯƠNG TÁC TRỰC TIẾP (60 FPS FLOOR-STACK PICKER)
  // ========================================================================
  _computeBuildingFootprintMm() {
    const fac = this.store.factory;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of fac.slabs || []) {
      minX = Math.min(minX, s.x);
      minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x + s.w);
      maxY = Math.max(maxY, s.y + s.d);
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = Math.max(12000, Number(fac.meta?.width || 24000));
      maxY = Math.max(10000, Number(fac.meta?.depth || 16000));
    }
    return {
      minX, minY, maxX, maxY,
      w: Math.max(4000, maxX - minX),
      d: Math.max(4000, maxY - minY),
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5
    };
  }

  getFloorPickerSummary(levelId) {
    const fac = this.store.factory;
    const levels = [...(fac.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const idx = levels.findIndex(l => l.id === levelId);
    const lv = idx >= 0 ? levels[idx] : levels[0];
    if (!lv) return null;
    const lvId = lv.id;
    const partsOnLv = (fac.parts || []).filter(p => (p.levelId || 'lv-1') === lvId && p.id !== '__ghost__');
    const opsOnLv = partsOnLv.filter(p => p.groupId === 7 || p.shape === 'operator' || String(p.assetId || '').startsWith('OPR_'));
    const equipOnLv = partsOnLv.filter(p => p.lineId !== 'line-struct' && p.shape !== 'column');
    const lineKeys = new Set();
    for (const fm of fac.floorMarkings || []) {
      if ((fm.levelId || 'lv-1') !== lvId) continue;
      if (fm.markingType === 'yellow_zone' || fm.markingType === 'yellow_esd') {
        const parsed = parseLineZoneTag(fm.label || '');
        lineKeys.add(parsed.lineKey || fm.id);
      }
    }
    const slabsOnLv = (fac.slabs || []).filter(s => (s.levelId || 'lv-1') === lvId);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of slabsOnLv) {
      minX = Math.min(minX, s.x);
      minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x + s.w);
      maxY = Math.max(maxY, s.y + s.d);
    }
    if (!Number.isFinite(minX)) {
      const bf = this._computeBuildingFootprintMm();
      minX = bf.minX; minY = bf.minY; maxX = bf.maxX; maxY = bf.maxY;
    }
    return {
      level: lv,
      levelId: lvId,
      index: idx + 1,
      elevationMm: Number(lv.elevation || 0),
      heightMm: Number(lv.height || 4500),
      lineCount: lineKeys.size,
      equipCount: equipOnLv.length,
      opCount: opsOnLv.length,
      boundsMm: { minX, minY, maxX, maxY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 }
    };
  }

  _getFloorPickerCachedMat(cacheKey, factory) {
    let mat = this.matCache.get(cacheKey);
    if (!mat) {
      mat = factory();
      if (mat) {
        mat.userData = { ...(mat.userData || {}), _sharedCached: true };
        this.matCache.set(cacheKey, mat);
      }
    }
    return mat;
  }

  _addDashedRectBars3D(parent, x0, z0, x1, z1, dashMat) {
    const THREE = this.THREE;
    const thick = 0.085;
    const barH = 0.022;
    const yPos = 0.025;
    const emitEdge = (ax, az, bx, bz) => {
      const dx = bx - ax;
      const dz = bz - az;
      const span = Math.hypot(dx, dz);
      if (span < 0.2) return;
      const count = Math.max(3, Math.min(12, Math.round(span / 1.45)));
      const step = span / count;
      const dashLen = Math.min(step * 0.60, Math.max(0.35, step - 0.30));
      const isHoriz = Math.abs(dx) >= Math.abs(dz);
      for (let i = 0; i < count; i++) {
        const frac = (i + 0.5) / count;
        const px = ax + dx * frac;
        const pz = az + dz * frac;
        const bar = new THREE.Mesh(this.unitBox, dashMat);
        bar.scale.set(isHoriz ? dashLen : thick, barH, isHoriz ? thick : dashLen);
        bar.position.set(px, yPos, pz);
        bar.renderOrder = 16;
        parent.add(bar);
      }
    };
    emitEdge(x0, z0, x1, z0);
    emitEdge(x1, z0, x1, z1);
    emitEdge(x1, z1, x0, z1);
    emitEdge(x0, z1, x0, z0);
  }

  _buildSlabRim3D(rectsMm, colorHex = 0x06b6d4, rimThickM = 0.14, rimHeightM = 0.085, opacity = 0.95) {
    const THREE = this.THREE;
    const rimGrp = new THREE.Group();
    const opKey = opacity.toFixed(2);
    const coreMat = this._getFloorPickerCachedMat(`fp_rim_core|${colorHex}|${opKey}`, () => new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: opacity < 0.99,
      opacity,
      depthWrite: false
    }));
    const glowMat = this._getFloorPickerCachedMat(`fp_rim_glow|${colorHex}|${opKey}`, () => new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: opacity * 0.24,
      depthWrite: false
    }));
    for (const r of rectsMm) {
      const x0 = r.x * MM_TO_M, z0 = r.y * MM_TO_M;
      const wM = Math.max(1.0, r.w * MM_TO_M), dM = Math.max(1.0, r.d * MM_TO_M);
      const cx = x0 + wM * 0.5, cz = z0 + dM * 0.5;
      for (const [sx, sz, px, pz] of [
        [wM + rimThickM * 2, rimThickM, cx, z0 - rimThickM * 0.3],
        [wM + rimThickM * 2, rimThickM, cx, z0 + dM + rimThickM * 0.3],
        [rimThickM, dM + rimThickM * 2, x0 - rimThickM * 0.3, cz],
        [rimThickM, dM + rimThickM * 2, x0 + wM + rimThickM * 0.3, cz]
      ]) {
        const bar = new THREE.Mesh(this.unitBox, coreMat);
        bar.scale.set(sx, rimHeightM, sz);
        bar.position.set(px, 0.015, pz);
        bar.renderOrder = 18;
        rimGrp.add(bar);

        const halo = new THREE.Mesh(this.unitBox, glowMat);
        halo.scale.set(sx + 0.18, rimHeightM * 0.55, sz + 0.18);
        halo.position.set(px, 0.010, pz);
        halo.renderOrder = 17;
        rimGrp.add(halo);
      }
    }
    rimGrp.userData = { coreMat, glowMat };
    return rimGrp;
  }

  _buildHoverSpotlightPlatform3D(rectsMm) {
    const THREE = this.THREE;
    const auraGrp = new THREE.Group();
    const sheenMat = this._getFloorPickerCachedMat('fp_hover_sheen', () => new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide
    }));
    const bracketMat = this._getFloorPickerCachedMat('fp_hover_bracket', () => new THREE.MeshBasicMaterial({
      color: 0xecfeff,
      transparent: true,
      opacity: 0.96,
      depthWrite: false
    }));
    const rim = this._buildSlabRim3D(rectsMm, 0x22d3ee, 0.22, 0.14, 0.98);
    auraGrp.add(rim);

    for (const r of rectsMm) {
      const x0 = r.x * MM_TO_M, z0 = r.y * MM_TO_M;
      const wM = Math.max(1.0, r.w * MM_TO_M), dM = Math.max(1.0, r.d * MM_TO_M);
      const cx = x0 + wM * 0.5, cz = z0 + dM * 0.5;

      // Đệm ánh sáng xanh ngọc phủ dưới và trên mặt sàn giúp tầng đang trỏ nổi bật hoàn toàn khỏi chồng tầng
      const sheen = new THREE.Mesh(this.unitPlane, sheenMat);
      sheen.scale.set(wM + 0.55, 1, dM + 0.55);
      sheen.position.set(cx, 0.024, cz);
      sheen.renderOrder = 16;
      auraGrp.add(sheen);

      // 4 Ngàm góc chữ L phát sáng trắng-ngọc chuẩn Studio CAD ở 4 góc tấm sàn
      const armL = Math.min(1.6, Math.max(0.65, Math.min(wM, dM) * 0.12));
      const armT = 0.14;
      const pad = 0.28;
      const corners = [
        { x: x0 - pad, z: z0 - pad, sx: 1, sz: 1 },
        { x: x0 + wM + pad, z: z0 - pad, sx: -1, sz: 1 },
        { x: x0 + wM + pad, z: z0 + dM + pad, sx: -1, sz: -1 },
        { x: x0 - pad, z: z0 + dM + pad, sx: 1, sz: -1 }
      ];
      for (const c of corners) {
        const b1 = new THREE.Mesh(this.unitBox, bracketMat);
        b1.scale.set(armL, 0.09, armT);
        b1.position.set(c.x + c.sx * (armL * 0.5), 0.045, c.z);
        b1.renderOrder = 20;
        const b2 = new THREE.Mesh(this.unitBox, bracketMat);
        b2.scale.set(armT, 0.09, armL);
        b2.position.set(c.x, 0.045, c.z + c.sz * (armL * 0.5));
        b2.renderOrder = 20;
        auraGrp.add(b1, b2);
      }
    }
    auraGrp.userData = { sheenMat, bracketMat, rim };
    return auraGrp;
  }

  isMotionBusy() {
    return Boolean(
      this._flyAnimId ||
      this._spatialRaf ||
      this._orbitPointerActive ||
      this._interactiveDprActive ||
      this.store?.floorPickerOpen
    );
  }

  _cancelFloorPickerIdleWarmup() {
    if (this._floorPickerWarmupId == null) return;
    if (this._floorPickerWarmupIsIdle && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._floorPickerWarmupId);
    } else {
      clearTimeout(this._floorPickerWarmupId);
    }
    this._floorPickerWarmupId = null;
    this._floorPickerWarmupIsIdle = false;
  }

  _scheduleFloorPickerIdleWarmup(delayMs = 380) {
    if (this.mode !== 'three' || !this.store || !this.floorPickerGroup) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (this.store.floorPickerOpen) return;
    this._cancelFloorPickerIdleWarmup();
    const run = () => {
      this._floorPickerWarmupId = null;
      this._floorPickerWarmupIsIdle = false;
      if (this.mode !== 'three' || !this.store || !this.floorPickerGroup || this.store.floorPickerOpen) return;
      if (this.isMotionBusy()) {
        this._scheduleFloorPickerIdleWarmup(900);
        return;
      }
      this._prewarmFloorPickerOverlay();
    };
    if (typeof requestIdleCallback === 'function') {
      this._floorPickerWarmupIsIdle = true;
      this._floorPickerWarmupId = requestIdleCallback(run, { timeout: Math.max(900, delayMs + 900) });
    } else {
      this._floorPickerWarmupIsIdle = false;
      this._floorPickerWarmupId = setTimeout(run, delayMs);
    }
  }

  _computeFloorPickerOverlaySig() {
    const fac = this.store?.factory;
    if (!fac) return '';
    const isWsMode = this.store.spatialScopeMode === 'workshop';
    const levels = [...(fac.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const lvSig = levels.map(l => `${l.id}:${Math.round(Number(l.elevation) || 0)}:${Math.round(Number(l.height) || 3600)}:${l.visible === false ? 0 : 1}:${l.storyIndex || ''}`).join(',');
    const slabSig = (fac.slabs || []).map(s => `${s.levelId || 'lv-1'}:${Math.round(s.x)},${Math.round(s.y)},${Math.round(s.w)},${Math.round(s.d)}`).join(';');
    let extra = '';
    if (isWsMode) {
      const wsList = this.store.getWorkshops ? this.store.getWorkshops() : [];
      extra = `ws=${this.store.activeWorkshopId || ''}|wc=${this.store.workshopCustomFlags ? 1 : 0}|` +
        wsList.map(w => `${w.id}:${w.visible ? 1 : 0}:${(w.rects || []).length}`).join(',');
    } else {
      const topLv = levels[levels.length - 1];
      const stepMm = topLv && this.store.computeLevelWallTopStepMm
        ? this.store.computeLevelWallTopStepMm(topLv.id)
        : Math.max(2400, Math.round(Number(topLv?.height || 3600)));
      extra = `act=${this.store.activeLevelId || ''}|step=${stepMm}|vo=${this.store.isViewOnlyShareLocked?.() ? 1 : 0}`;
    }
    return `${isWsMode ? 'W' : 'L'}|${this.store.levelViewMode || ''}|${getLang()}|${lvSig}|${slabSig}|${extra}`;
  }

  _detachFloorPickerToCache() {
    if (!this.floorPickerGroup) return;
    while (this.floorPickerGroup.children.length > 0) {
      this.floorPickerGroup.remove(this.floorPickerGroup.children[0]);
    }
    this.floorPickerPickables = [];
    this.floorPickerGroup.visible = false;
    this._floorPickerHoverKey = '';
  }

  _disposeFloorPickerCache() {
    if (this._floorPickerCache?.plates?.length) {
      for (const pl of this._floorPickerCache.plates) {
        if (pl?.parent) pl.parent.remove(pl);
        this._disposeSubtreeNonShared(pl);
      }
    }
    this._floorPickerCache = null;
    this._floorPickerBuildSig = '';
    this._floorPickerPickablesCached = [];
    if (this.floorPickerGroup) {
      this._disposeOverlayGroup(this.floorPickerGroup);
      this.floorPickerGroup.visible = false;
    }
    this.floorPickerPickables = [];
    this._floorPickerMeta?.clear?.();
    this._floorPickerHoverKey = '';
  }

  _prewarmFloorPickerOverlay() {
    if (!this.floorPickerGroup || !this.THREE || !this.store || this.store.floorPickerOpen) return;
    const sig = this._computeFloorPickerOverlaySig();
    if (!sig || this._floorPickerCache?.sig === sig) return;
    this._buildFloorPickerOverlayContents(sig, { prewarm: true });
    // Khởi tạo trước nhóm vật liệu mờ dùng chung cho lớp chọn tầng + nạp texture nhãn lên GPU khi rảnh
    const addMeta = this._floorPickerMeta?.get('__add_level__');
    if (addMeta?.addStencilTex && this.renderer?.initTexture) {
      try { this.renderer.initTexture(addMeta.addStencilTex); } catch (_) { /* ignore */ }
    }
    this._setLevelPickerOpacityFast(this.floorPickerGroup, 0.5, { force: true });
    this._setLevelPickerOpacityFast(this.floorPickerGroup, 1.0, { force: true });
    this._detachFloorPickerToCache();
    if (this.floorPickerGroup.userData) {
      this.floorPickerGroup.userData._lastFastOp = undefined;
    }
  }

  _rebuildFloorPickerOverlay(keepForFadeOut = false) {
    if (!this.floorPickerGroup || !this.THREE) return;
    if (!this.store?.floorPickerOpen) {
      this.floorPickerPickables = [];
      if (keepForFadeOut && this.floorPickerGroup.children.length > 0) {
        return;
      }
      // Gỡ các tấm con khỏi floorPickerGroup (giữ cache ngoài scene để children.length === 0 khi đóng và mở lại tức thời!)
      this._detachFloorPickerToCache();
      return;
    }
    this._cancelFloorPickerIdleWarmup();
    const sig = this._computeFloorPickerOverlaySig();
    if (
      sig &&
      this._floorPickerCache &&
      this._floorPickerCache.sig === sig &&
      this._floorPickerCache.plates?.length > 0
    ) {
      for (const pl of this._floorPickerCache.plates) {
        if (pl.parent !== this.floorPickerGroup) {
          this.floorPickerGroup.add(pl);
        }
      }
      this._floorPickerMeta = this._floorPickerCache.meta;
      this.floorPickerPickables = (this._floorPickerCache.pickables || []).slice();
      this.floorPickerGroup.visible = true;
      if (this.floorPickerGroup.userData) {
        this.floorPickerGroup.userData._lastFastOp = undefined;
      }
      this._floorPickerHoverKey = '';
      for (const meta of this._floorPickerMeta.values()) {
        if (meta.hoverRim) meta.hoverRim.visible = false;
        if (meta.activeRim) meta.activeRim.visible = true;
        if (meta.addFillMat) meta.addFillMat.opacity = 0.09;
        meta.hoverWeight = 0;
        meta._vHover = 0;
      }
      if (this._floorPickerHovered) {
        this._floorPickerHoverKey = '__force__';
        this.setFloorPickerHover(this._floorPickerHovered);
      }
      return;
    }
    this._buildFloorPickerOverlayContents(sig, { prewarm: false });
  }

  _buildFloorPickerOverlayContents(sig, { prewarm = false } = {}) {
    this._disposeFloorPickerCache();
    const builtPickables = [];
    this.floorPickerPickables = prewarm ? [] : builtPickables;
    this._floorPickerPickablesCached = builtPickables;
    this._floorPickerMeta = new Map();
    this._floorPickerHoverKey = '';
    this._floorPickerBuildSig = sig || '';
    const THREE = this.THREE;
    this.floorPickerGroup.visible = !prewarm;

    const fac = this.store.factory;
    const levels = [...(fac.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const bf = this._computeBuildingFootprintMm();
    const isWsMode = this.store.spatialScopeMode === 'workshop';
    const hitMat = this._getFloorPickerCachedMat('fp_hit_box', () => new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.001,
      depthWrite: false,
      side: THREE.DoubleSide
    }));

    if (isWsMode) {
      const workshops = this.store.getWorkshops ? this.store.getWorkshops() : [];
      const actWs = this.store.getActiveWorkshop ? this.store.getActiveWorkshop() : null;
      workshops.forEach((ws, idx) => {
        if (this.store.workshopCustomFlags && !ws.visible) return;
        const lv = this.store.getLevelById(ws.levelId);
        if (lv && this.store.levelViewMode === 'custom' && lv.visible === false) return;

        const plateGrp = new THREE.Group();
        const realY = Number(lv?.elevation || 0) * MM_TO_M;
        const expY = (this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(ws.levelId) : 0) * MM_TO_M;
        const wOff = this.store.getWorkshopExplodeOffsetMm ? this.store.getWorkshopExplodeOffsetMm(ws.id) : { dx: 0, dy: 0 };
        plateGrp.position.set(wOff.dx * MM_TO_M, realY + expY, wOff.dy * MM_TO_M);

        for (const r of ws.rects) {
          const rwM = Math.max(1.0, r.w * MM_TO_M);
          const rdM = Math.max(1.0, r.d * MM_TO_M);
          const rcx = (r.x + r.w * 0.5) * MM_TO_M;
          const rcz = (r.y + r.d * 0.5) * MM_TO_M;
          const hitPayload = { kind: 'workshop', workshopId: ws.id, levelId: ws.levelId, index: idx + 1 };

          const hit = new THREE.Mesh(this.unitBox, hitMat);
          hit.scale.set(rwM + 0.45, 0.34, rdM + 0.45);
          hit.position.set(rcx, 0.02, rcz);
          hit.userData.floorPickerHit = hitPayload;
          builtPickables.push(hit);
          plateGrp.add(hit);

          const volHit = new THREE.Mesh(this.unitBox, hitMat);
          volHit.scale.set(Math.max(0.8, rwM - 0.2), 1.45, Math.max(0.8, rdM - 0.2));
          volHit.position.set(rcx, 0.78, rcz);
          volHit.userData.floorPickerHit = hitPayload;
          builtPickables.push(volHit);
          plateGrp.add(volHit);
        }

        const isActive = actWs?.id === ws.id;
        const hoverRim = this._buildHoverSpotlightPlatform3D(ws.rects);
        hoverRim.visible = false;
        plateGrp.add(hoverRim);

        const activeRim = this._buildSlabRim3D(ws.rects, isActive ? 0x10b981 : 0x38bdf8, isActive ? 0.13 : 0.08, isActive ? 0.075 : 0.048, isActive ? 0.78 : 0.28);
        plateGrp.add(activeRim);

        this.floorPickerGroup.add(plateGrp);
        this._floorPickerMeta.set(`ws:${ws.id}`, {
          kind: 'workshop',
          workshopId: ws.id,
          levelId: ws.levelId,
          index: idx,
          realY,
          plateGrp,
          hoverRim,
          activeRim,
          rects: ws.rects,
          hoverWeight: 0,
          targetWeight: 0,
          curOpacity: 1,
          targetOpacity: 1
        });
      });

      this._floorPickerCache = {
        sig: this._floorPickerBuildSig,
        plates: [...this.floorPickerGroup.children],
        meta: this._floorPickerMeta,
        pickables: builtPickables
      };
      if (!prewarm && this._floorPickerHovered) {
        this._floorPickerHoverKey = '__force__';
        this.setFloorPickerHover(this._floorPickerHovered);
      }
      return;
    }

    // 1. Tạo tấm tương tác (bao gồm cả mặt sàn lẫn khối không gian thiết bị trên sàn) & bệ phát sáng nổi bật cho từng Tầng
    levels.forEach((lv, idx) => {
      if (this.store.levelViewMode === 'custom' && lv.visible === false) return;
      const lvId = lv.id;
      const slabsOnLv = (fac.slabs || []).filter(s => (s.levelId || 'lv-1') === lvId);
      const rects = slabsOnLv.length
        ? slabsOnLv.map(s => ({ x: s.x, y: s.y, w: s.w, d: s.d }))
        : [{ x: bf.minX, y: bf.minY, w: bf.w, d: bf.d }];

      const plateGrp = new THREE.Group();
      const realY = Number(lv.elevation || 0) * MM_TO_M;
      const expY = (this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0) * MM_TO_M;
      plateGrp.position.y = realY + expY;

      for (const r of rects) {
        const rwM = Math.max(1.0, r.w * MM_TO_M);
        const rdM = Math.max(1.0, r.d * MM_TO_M);
        const rcx = (r.x + r.w * 0.5) * MM_TO_M;
        const rcz = (r.y + r.d * 0.5) * MM_TO_M;
        const hitPayload = { kind: 'level', levelId: lvId, index: idx + 1 };

        // Tấm bắt chuột mặt sàn (mở rộng viền +0.55m để trỏ mép sàn cực nhạy)
        const hit = new THREE.Mesh(this.unitBox, hitMat);
        hit.scale.set(rwM + 0.55, 0.34, rdM + 0.55);
        hit.position.set(rcx, 0.02, rcz);
        hit.userData.floorPickerHit = hitPayload;
        builtPickables.push(hit);
        plateGrp.add(hit);

        // Khối bắt chuột không gian máy trên tầng (cao 1.45m) để trỏ thẳng vào máy/chuyền trên tầng cũng nhận đúng tầng đó!
        const volHit = new THREE.Mesh(this.unitBox, hitMat);
        volHit.scale.set(Math.max(0.8, rwM - 0.2), 1.45, Math.max(0.8, rdM - 0.2));
        volHit.position.set(rcx, 0.78, rcz);
        volHit.userData.floorPickerHit = hitPayload;
        builtPickables.push(volHit);
        plateGrp.add(volHit);
      }

      const isActive = lvId === this.store.activeLevelId;
      const hoverRim = this._buildHoverSpotlightPlatform3D(rects);
      hoverRim.visible = false;
      plateGrp.add(hoverRim);

      const activeRim = this._buildSlabRim3D(rects, isActive ? 0x10b981 : 0x38bdf8, isActive ? 0.13 : 0.08, isActive ? 0.075 : 0.048, isActive ? 0.72 : 0.22);
      plateGrp.add(activeRim);

      this.floorPickerGroup.add(plateGrp);
      this._floorPickerMeta.set(lvId, {
        kind: 'level',
        levelId: lvId,
        index: idx,
        realY,
        plateGrp,
        hoverRim,
        activeRim,
        rects,
        hoverWeight: 0,
        targetWeight: 0,
        curOpacity: 1,
        targetOpacity: 1
      });
    });

    // 2. Nút nhanh đồng trục "+ Thêm tầng (+m)" trên đỉnh chồng tầng khi đang mở bảng Tách tầng 3D (ẩn khi khóa Chỉ xem)
    if (this.store.isViewOnlyShareLocked?.()) {
      this._floorPickerCache = {
        sig: this._floorPickerBuildSig,
        plates: [...this.floorPickerGroup.children],
        meta: this._floorPickerMeta,
        pickables: builtPickables
      };
      return;
    }
    const topLv = levels[levels.length - 1] || { id: 'lv-1', elevation: 0, height: 3600 };
    const stepMm = this.store.computeLevelWallTopStepMm
      ? this.store.computeLevelWallTopStepMm(topLv.id)
      : Math.max(2400, Math.round(Number(topLv.height || 3600)));
    const nextElevMm = Number(topLv.elevation || 0) + stepMm;
    const topSlabs = (fac.slabs || []).filter(s => (s.levelId || 'lv-1') === topLv.id);
    const ghostRects = topSlabs.length
      ? topSlabs.map(s => ({ x: s.x, y: s.y, w: s.w, d: s.d }))
      : [{ x: bf.minX, y: bf.minY, w: bf.w, d: bf.d }];

    const addGrp = new THREE.Group();
    const prog = Math.max(0, Math.min(1, Number(this.store.explodeProgress || 0)));
    const maxStoryIdx = Math.max(1, ...levels.map(l => (this.store.getLevelStoryIndex ? this.store.getLevelStoryIndex(l.id) : 1)));
    const addRealY = nextElevMm * MM_TO_M;
    const addExpY = maxStoryIdx * 4.8 * prog;
    addGrp.position.y = addRealY + addExpY;

    const addFillMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const addDashMat = this._getFloorPickerCachedMat('fp_add_dash', () => new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    }));
    for (const r of ghostRects) {
      const wM = Math.max(1.0, r.w * MM_TO_M);
      const dM = Math.max(1.0, r.d * MM_TO_M);
      const cx = (r.x + r.w * 0.5) * MM_TO_M;
      const cz = (r.y + r.d * 0.5) * MM_TO_M;

      const fill = new THREE.Mesh(this.unitPlane, addFillMat);
      fill.scale.set(wM, 1, dM);
      fill.position.set(cx, 0.01, cz);
      fill.renderOrder = 15;
      addGrp.add(fill);

      const hit = new THREE.Mesh(this.unitBox, hitMat);
      hit.scale.set(wM + 0.45, 0.36, dM + 0.45);
      hit.position.set(cx, 0.02, cz);
      hit.userData.floorPickerHit = { kind: 'add_level', nextElevMm, stepMm };
      builtPickables.push(hit);
      addGrp.add(hit);

      // Dùng vạch đứt unitBox + MeshBasicMaterial sẵn có thay cho LineDashedMaterial (triệt tiêu 100% biên dịch shader mới & 0 BufferGeometry phát sinh)
      const x0 = r.x * MM_TO_M, z0 = r.y * MM_TO_M;
      this._addDashedRectBars3D(addGrp, x0, z0, x0 + wM, z0 + dM, addDashMat);
    }

    const addHoverRim = this._buildHoverSpotlightPlatform3D(ghostRects);
    addHoverRim.visible = false;
    addGrp.add(addHoverRim);

    const plusLabelTxt = `+ ${t('add_level')} (+${(nextElevMm * 0.001).toFixed(1).replace(/\.0$/, '')}m)`;
    const mainGhost = ghostRects[0];
    const addStencil = this._createFloorStencilMesh(THREE, plusLabelTxt, {
      accent: '#06b6d4',
      textColor: '#ecfeff',
      bgFill: 'rgba(8, 25, 38, 0.88)',
      maxW: Math.min(Math.max(2.6, mainGhost.w * MM_TO_M * 0.42), 6.2),
      maxD: Math.min(Math.max(0.9, mainGhost.d * MM_TO_M * 0.18), 1.45),
      rotDeg: 0
    });
    if (addStencil) {
      addStencil.position.set(
        (mainGhost.x + mainGhost.w * 0.5) * MM_TO_M,
        0.032,
        (mainGhost.y + mainGhost.d * 0.5) * MM_TO_M
      );
      addGrp.add(addStencil);
    }

    this.floorPickerGroup.add(addGrp);
    this._floorPickerMeta.set('__add_level__', {
      kind: 'add_level',
      nextElevMm,
      stepMm,
      levelCount: levels.length,
      maxStoryIdx,
      realY: addRealY,
      plateGrp: addGrp,
      hoverRim: addHoverRim,
      addFillMat,
      addStencilTex: addStencil?.material?.map || null,
      hoverWeight: 0,
      targetWeight: 0,
      boundsMm: {
        minX: bf.minX, minY: bf.minY, maxX: bf.maxX, maxY: bf.maxY,
        cx: bf.cx, cy: bf.cy
      }
    });

    this._floorPickerCache = {
      sig: this._floorPickerBuildSig,
      plates: [...this.floorPickerGroup.children],
      meta: this._floorPickerMeta,
      pickables: builtPickables
    };

    if (!prewarm && this._floorPickerHovered) {
      this._floorPickerHoverKey = '__force__';
      this.setFloorPickerHover(this._floorPickerHovered);
    }
  }

  floorPickerAtPointer(clientX, clientY) {
    if (!this.store?.floorPickerOpen || !this.raycaster || !this.camera || !this.canvas) return null;
    if (!this.floorPickerPickables?.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1
    };
    this.raycaster.setFromCamera(ndc, this.camera);
    this.floorPickerGroup?.updateMatrixWorld?.(true);
    const hits = this.raycaster.intersectObjects(this.floorPickerPickables, false);
    if (!hits.length) return null;
    return hits[0].object?.userData?.floorPickerHit || null;
  }

  _computeFullWorkshopOffsetM(ws, siblingsOnLevel = null) {
    if (!ws) return { dx: 0, dz: 0 };
    const siblings = siblingsOnLevel || (this.store?.getWorkshops ? this.store.getWorkshops(ws.levelId) : []);
    if (siblings.length <= 1) return { dx: 0, dz: 0 };
    let sumX = 0, sumY = 0;
    for (const sb of siblings) { sumX += sb.cx; sumY += sb.cy; }
    const fcx = sumX / siblings.length;
    const fcy = sumY / siblings.length;
    const vx = ws.cx - fcx;
    const vy = ws.cy - fcy;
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
    return { dx: ux * 3.8, dz: uy * 3.8 };
  }

  _stepCriticallyDampedSpring(pos, vel, target, omega, dt, epsPos = 0.0005, epsVel = 0.002) {
    const diff = pos - target;
    if (Math.abs(diff) <= epsPos && Math.abs(vel) <= epsVel) {
      return { pos: target, vel: 0, moving: false };
    }
    const expTerm = Math.exp(-omega * dt);
    const c1 = diff;
    const c2 = vel + omega * diff;
    const nextPos = target + (c1 + c2 * dt) * expTerm;
    const nextVel = (c2 - omega * (c1 + c2 * dt)) * expTerm;
    return { pos: nextPos, vel: nextVel, moving: true };
  }

  onSpatialVisibilityChanged({ animate = true } = {}) {
    if (this.mode !== 'three' || !this.store) return;
    this._syncActiveFloorGuides();
    this._rebuildFloorPickerOverlay(Boolean(animate && !this.store.floorPickerOpen));
    this.syncSpatialVisualState({ immediate: !animate });
    if (!this.store.floorPickerOpen) {
      this._updateClearanceAndPortOverlays();
      this._updateVehicleRouteOverlays();
    }
    this._onSceneRebuilt?.('spatial');
    this.requestRender();
  }

  syncSpatialVisualState({ immediate = false, onDone = null } = {}) {
    if (!this.store || this.mode !== 'three') {
      onDone?.();
      return;
    }
    if (!this._spatialLvState) this._spatialLvState = new Map();
    if (!this._spatialWsState) this._spatialWsState = new Map();
    if (!Number.isFinite(this._spatialOverlayAlpha)) {
      this._spatialOverlayAlpha = this.store.floorPickerOpen ? 1.0 : 0.0;
      this._spatialOverlayVel = 0;
    }
    if (!Number.isFinite(this._spatialProg)) {
      this._spatialProg = Number(this.store.explodeProgress || (this.store.floorPickerOpen ? 1 : 0));
      this._spatialProgVel = 0;
    }

    const isExploded = Boolean(this.store.floorPickerOpen || this.store._explodedLevels);
    const isWsMode = this.store.spatialScopeMode === 'workshop';
    const openingFromClosed = !immediate && isExploded && !this._wasSpatialExploded;
    this._wasSpatialExploded = isExploded;

    const levelsAsc = [...(this.store.factory?.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const workshopsAll = this.store.getWorkshops ? this.store.getWorkshops() : [];
    const wsByLevel = new Map();
    for (const ws of workshopsAll) {
      if (!wsByLevel.has(ws.levelId)) wsByLevel.set(ws.levelId, []);
      wsByLevel.get(ws.levelId).push(ws);
    }

    const modeToOp = (m) => (m === 'hidden' ? 0.0 : (m === 'ghost' ? 0.21 : 1.0));
    const hov = this.store.floorPickerOpen ? this._floorPickerHovered : null;
    const hovKind = hov?.kind || null;
    const hovLvId = hovKind === 'level' ? hov.levelId : null;
    const hovWsId = hovKind === 'workshop' ? hov.workshopId : null;

    // 1. Mục tiêu Y & Opacity cho từng Tầng (dùng storyIndex để các tầng lệch cốt cùng bậc tách lớp đồng đều)
    levelsAsc.forEach((lv, idx) => {
      const lvId = lv.id;
      const storyIdx = this.store.getLevelStoryIndex ? this.store.getLevelStoryIndex(lvId) : (idx + 1);
      const targetY = isExploded ? ((storyIdx - 1) * 4.8) : 0.0;
      let baseMode;
      if (isExploded) {
        baseMode = this.store.levelViewMode === 'custom'
          ? this.store.getUnexplodedLevelDisplayMode(lvId)
          : 'full';
      } else {
        baseMode = this.store.getUnexplodedLevelDisplayMode(lvId);
      }
      let hovMult = 1.0;
      if (this.store.floorPickerOpen && !isWsMode && hovKind) {
        hovMult = hovKind === 'add_level' ? 0.52 : (hovLvId === lvId ? 1.0 : 0.26);
      }
      const targetOp = modeToOp(baseMode) * hovMult;
      const targetHovLift = (this.store.floorPickerOpen && !isWsMode && hovLvId === lvId) ? 1.0 : 0.0;

      let st = this._spatialLvState.get(lvId);
      if (!st) {
        const lowerLv = idx > 0 ? levelsAsc[idx - 1] : null;
        const lowerSt = lowerLv ? this._spatialLvState.get(lowerLv.id) : null;
        const spawnAnimated = !immediate && isExploded && lowerSt;
        const unexpOp = modeToOp(this.store.getUnexplodedLevelDisplayMode(lvId));
        st = {
          curY: immediate ? targetY : (spawnAnimated ? lowerSt.curY : 0),
          vy: 0,
          curOp: immediate ? targetOp : (spawnAnimated ? 0.0 : unexpOp),
          vOp: 0,
          curLift: immediate ? targetHovLift : 0,
          vLift: 0,
          delayS: 0,
          targetY,
          targetOp,
          targetLift: targetHovLift
        };
        this._spatialLvState.set(lvId, st);
      } else {
        st.targetY = targetY;
        st.targetOp = targetOp;
        st.targetLift = targetHovLift;
        if (openingFromClosed) {
          st.delayS = Math.min(0.14, idx * 0.036);
        } else if (st.delayS > 0 && !isExploded) {
          st.delayS = 0;
        }
        if (immediate) {
          st.curY = targetY; st.vy = 0;
          st.curOp = targetOp; st.vOp = 0;
          st.curLift = targetHovLift; st.vLift = 0;
          st.delayS = 0;
        }
      }
    });

    // 2. Mục tiêu (X, Z) & Opacity cho từng Xưởng
    workshopsAll.forEach((ws, gIdx) => {
      const siblings = wsByLevel.get(ws.levelId) || [ws];
      const fullOff = (isExploded && isWsMode) ? this._computeFullWorkshopOffsetM(ws, siblings) : { dx: 0, dz: 0 };
      let targetOp;
      if (isWsMode) {
        let baseMode;
        if (isExploded) {
          const lv = this.store.getLevelById(ws.levelId);
          if (this.store.levelViewMode === 'custom' && lv?.visible === false) baseMode = 'hidden';
          else baseMode = this.store.workshopCustomFlags ? this.store.getUnexplodedWorkshopDisplayMode(ws.id) : 'full';
        } else {
          baseMode = this.store.getUnexplodedWorkshopDisplayMode(ws.id);
        }
        const hovMult = (this.store.floorPickerOpen && hovKind === 'workshop')
          ? (hovWsId === ws.id ? 1.0 : 0.26)
          : 1.0;
        targetOp = modeToOp(baseMode) * hovMult;
      } else {
        targetOp = this._spatialLvState.get(ws.levelId)?.targetOp ?? 1.0;
      }
      const targetHovLift = (this.store.floorPickerOpen && isWsMode && hovWsId === ws.id) ? 1.0 : 0.0;

      let wst = this._spatialWsState.get(ws.id);
      if (!wst) {
        const unexpMode = isWsMode
          ? this.store.getUnexplodedWorkshopDisplayMode(ws.id)
          : this.store.getUnexplodedLevelDisplayMode(ws.levelId);
        const initOp = immediate ? targetOp : modeToOp(unexpMode);
        wst = {
          levelId: ws.levelId,
          curX: immediate ? fullOff.dx : 0,
          vx: 0,
          curZ: immediate ? fullOff.dz : 0,
          vz: 0,
          curOp: initOp,
          vOp: 0,
          curLift: immediate ? targetHovLift : 0,
          vLift: 0,
          delayS: 0,
          targetX: fullOff.dx,
          targetZ: fullOff.dz,
          targetOp,
          targetLift: targetHovLift
        };
        this._spatialWsState.set(ws.id, wst);
      } else {
        wst.levelId = ws.levelId;
        wst.targetX = fullOff.dx;
        wst.targetZ = fullOff.dz;
        wst.targetOp = targetOp;
        wst.targetLift = targetHovLift;
        if (openingFromClosed && isWsMode) {
          wst.delayS = Math.min(0.14, gIdx * 0.032);
        } else if (!isExploded) {
          wst.delayS = 0;
        }
        if (immediate) {
          wst.curX = fullOff.dx; wst.vx = 0;
          wst.curZ = fullOff.dz; wst.vz = 0;
          wst.curOp = targetOp; wst.vOp = 0;
          wst.curLift = targetHovLift; wst.vLift = 0;
          wst.delayS = 0;
        }
      }
    });

    this._targetOverlayAlpha = this.store.floorPickerOpen ? 1.0 : 0.0;
    this._targetSpatialProg = isExploded ? 1.0 : 0.0;
    this._syncMultiFloorShadowCasters();
    if (onDone) {
      if (!this._spatialDoneCbs) this._spatialDoneCbs = [];
      this._spatialDoneCbs.push(onDone);
    }

    if (immediate || typeof requestAnimationFrame !== 'function') {
      this._spatialOverlayAlpha = this._targetOverlayAlpha;
      this._spatialOverlayVel = 0;
      this._spatialProg = this._targetSpatialProg;
      this._spatialProgVel = 0;
      this.store.explodeProgress = this._spatialProg;
      if (!this.store?.floorPickerOpen && this.floorPickerGroup?.children?.length) {
        this._detachFloorPickerToCache();
      }
      this._applySpatialStateToScene();
      this._flushSpatialDoneCbs();
      return;
    }

    this._applySpatialStateToScene();
    this._ensureSpatialSpringLoop();
  }

  _flushSpatialDoneCbs() {
    if (!this._spatialDoneCbs?.length) return;
    const cbs = this._spatialDoneCbs.splice(0, this._spatialDoneCbs.length);
    for (const fn of cbs) {
      try { fn(); } catch (_) {}
    }
  }

  _ensureSpatialSpringLoop() {
    if (this._spatialRaf) return;
    let lastTs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const tick = (nowTs) => {
      this._spatialRaf = null;
      const now = nowTs || ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
      const dt = Math.min(0.045, Math.max(0.004, (now - lastTs) * 0.001));
      lastTs = now;

      let moving = false;
      const omegaPos = 9.4;   // Lò xo vị trí tới hạn êm ái (~520ms, v=0 tại t=0, liên tục vận tốc khi chuyển hướng giữa chừng)
      const omegaOp = 11.8;   // Lò xo hòa trộn độ mờ X-Ray / ẩn hiện (~380ms, 0 hiện tượng bật/tắt đột ngột)
      const omegaLift = 16.5; // Lò xo nâng nổi Hover nhạy mượt

      const pStep = this._stepCriticallyDampedSpring(this._spatialProg ?? 0, this._spatialProgVel ?? 0, this._targetSpatialProg ?? 0, omegaPos, dt, 0.0015, 0.004);
      this._spatialProg = Math.max(0, Math.min(1, pStep.pos));
      this._spatialProgVel = pStep.vel;
      if (pStep.moving) moving = true;
      if (this.store) this.store.explodeProgress = this._spatialProg;

      const ovStep = this._stepCriticallyDampedSpring(this._spatialOverlayAlpha ?? 0, this._spatialOverlayVel ?? 0, this._targetOverlayAlpha ?? 0, 13.5, dt, 0.004, 0.01);
      this._spatialOverlayAlpha = Math.max(0, Math.min(1, ovStep.pos));
      this._spatialOverlayVel = ovStep.vel;
      if (ovStep.moving) moving = true;

      if (this._spatialLvState) {
        for (const st of this._spatialLvState.values()) {
          let effDt = dt;
          if (st.delayS > 0) {
            if (dt <= st.delayS) {
              st.delayS -= dt;
              moving = true;
              effDt = 0;
            } else {
              effDt = dt - st.delayS;
              st.delayS = 0;
            }
          }
          if (effDt > 0) {
            const sy = this._stepCriticallyDampedSpring(st.curY, st.vy, st.targetY, omegaPos, effDt, 0.0008, 0.003);
            st.curY = sy.pos; st.vy = sy.vel;
            if (sy.moving) moving = true;

            const sop = this._stepCriticallyDampedSpring(st.curOp, st.vOp, st.targetOp, omegaOp, effDt, 0.003, 0.008);
            st.curOp = Math.max(0, Math.min(1, sop.pos)); st.vOp = sop.vel;
            if (sop.moving) moving = true;
          }
          const slf = this._stepCriticallyDampedSpring(st.curLift, st.vLift, st.targetLift, omegaLift, dt, 0.003, 0.008);
          st.curLift = Math.max(0, Math.min(1, slf.pos)); st.vLift = slf.vel;
          if (slf.moving) moving = true;
        }
      }

      if (this._spatialWsState) {
        for (const wst of this._spatialWsState.values()) {
          let effDt = dt;
          if (wst.delayS > 0) {
            if (dt <= wst.delayS) {
              wst.delayS -= dt;
              moving = true;
              effDt = 0;
            } else {
              effDt = dt - wst.delayS;
              wst.delayS = 0;
            }
          }
          if (effDt > 0) {
            const sx = this._stepCriticallyDampedSpring(wst.curX, wst.vx, wst.targetX, omegaPos, effDt, 0.0008, 0.003);
            wst.curX = sx.pos; wst.vx = sx.vel;
            if (sx.moving) moving = true;

            const sz = this._stepCriticallyDampedSpring(wst.curZ, wst.vz, wst.targetZ, omegaPos, effDt, 0.0008, 0.003);
            wst.curZ = sz.pos; wst.vz = sz.vel;
            if (sz.moving) moving = true;

            const sop = this._stepCriticallyDampedSpring(wst.curOp, wst.vOp, wst.targetOp, omegaOp, effDt, 0.003, 0.008);
            wst.curOp = Math.max(0, Math.min(1, sop.pos)); wst.vOp = sop.vel;
            if (sop.moving) moving = true;
          }
          const slf = this._stepCriticallyDampedSpring(wst.curLift, wst.vLift, wst.targetLift, omegaLift, dt, 0.003, 0.008);
          wst.curLift = Math.max(0, Math.min(1, slf.pos)); wst.vLift = slf.vel;
          if (slf.moving) moving = true;
        }
      }

      if (this._floorPickerMeta?.has('__add_level__')) {
        const addMeta = this._floorPickerMeta.get('__add_level__');
        const tw = (this.store?.floorPickerOpen && this._floorPickerHovered?.kind === 'add_level') ? 1.0 : 0.0;
        const slf = this._stepCriticallyDampedSpring(addMeta.hoverWeight || 0, addMeta._vHover || 0, tw, omegaLift, dt, 0.003, 0.008);
        addMeta.hoverWeight = Math.max(0, Math.min(1, slf.pos));
        addMeta._vHover = slf.vel;
        if (slf.moving) moving = true;
      }

      this._applySpatialStateToScene();

      if (moving) {
        if (!this.store?.floorPickerOpen) {
          this._spatialShadowTick = ((this._spatialShadowTick || 0) + 1) % 3;
          if (this._spatialShadowTick === 0) {
            this.markShadowDirty();
          }
        }
        this._spatialRaf = requestAnimationFrame(tick);
      } else {
        if (!this.store?.floorPickerOpen && this.floorPickerGroup?.children?.length) {
          this._detachFloorPickerToCache();
          this._scheduleFloorPickerIdleWarmup(450);
        }
        if (!this.store?.floorPickerOpen) {
          this._syncMultiFloorShadowCasters();
          this.markShadowDirty();
        }
        this._onSceneRebuilt?.('spatial');
        this._flushSpatialDoneCbs();
      }
    };
    this._spatialRaf = requestAnimationFrame(tick);
  }

  syncPartGroupsSpatialVisibility() {
    if (!this.partGroups?.size || !this.store) return;
    if (this._spotlightLineKey && this._spotlightSolo) return;
    const isWsMode = this.store.spatialScopeMode === 'workshop';
    const hasIsolate = Boolean(this.store.isolateTarget);
    const lvVisMap = new Map();
    const wsVisMap = isWsMode ? new Map() : null;

    const isLevelVisNow = (lvId) => {
      if (lvVisMap.has(lvId)) return lvVisMap.get(lvId);
      const lst = this._spatialLvState?.get(lvId);
      let v;
      if (lst) {
        v = lst.curOp > 0.006 || lst.targetOp > 0.006;
      } else {
        const m = this.store.getLevelDisplayMode
          ? this.store.getLevelDisplayMode(lvId)
          : (this.store.isLevelShown?.(lvId) ? 'full' : 'hidden');
        v = m !== 'hidden';
      }
      lvVisMap.set(lvId, v);
      return v;
    };

    const isWorkshopVisNow = (wsId, fallbackLvId) => {
      if (!wsId || !wsVisMap) return isLevelVisNow(fallbackLvId);
      if (wsVisMap.has(wsId)) return wsVisMap.get(wsId);
      const wst = this._spatialWsState?.get(wsId);
      let v;
      if (wst) {
        v = wst.curOp > 0.006 || wst.targetOp > 0.006;
      } else {
        const m = this.store.getWorkshopDisplayMode
          ? this.store.getWorkshopDisplayMode(wsId)
          : 'full';
        v = m !== 'hidden';
      }
      wsVisMap.set(wsId, v);
      return v;
    };

    const crowdReplaced = Boolean(this._crowdSimActive || this.crowdSimGroup?.children?.length);
    for (const entry of this.partGroups.values()) {
      const grp = entry?.group;
      const p = entry?.part;
      if (!grp || !p) continue;
      if (crowdReplaced && isCrowdGroupPart(p)) {
        if (grp.visible) grp.visible = false;
        entry._lastVisible = false;
        continue;
      }
      const parentUd = grp.parent?.userData;
      const lvId = entry._lastLevelId || parentUd?.levelId || p.levelId || 'lv-1';
      const wsId = isWsMode ? (entry._lastWorkshopId || parentUd?.workshopId || null) : null;
      let nextVis = isWsMode ? isWorkshopVisNow(wsId, lvId) : isLevelVisNow(lvId);
      if (nextVis && hasIsolate && this.store.getPartDisplayState?.(p) === 'hidden') {
        nextVis = false;
      }
      if (grp.visible !== nextVis) grp.visible = nextVis;
      entry._lastVisible = nextVis;
    }
  }

  _applySpatialStateToScene() {
    if (!this.store) return;
    const prog = Math.max(0, Math.min(1, Number(this._spatialProg ?? this.store.explodeProgress ?? 0)));

    if (this.levelLayerGroups) {
      for (const [lvId, lvGrp] of this.levelLayerGroups.entries()) {
        const st = this._spatialLvState?.get(lvId);
        const curY = st ? st.curY : ((this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0) * MM_TO_M);
        const lift = st ? st.curLift : 0;
        lvGrp.position.y = curY + lift * 0.34;
        lvGrp.position.z = lift * 0.26;
        const curOp = st ? st.curOp : 1.0;
        // Chỉ áp độ mờ trực tiếp lên các đối tượng con không nằm trong workshopLayerGroup (tránh nhân đôi opacity!)
        this._setLevelPickerOpacityFast(lvGrp, curOp, { skipWorkshopSubgroups: true });
      }
    }

    if (this.workshopLayerGroups) {
      for (const [wsId, wsGrp] of this.workshopLayerGroups.entries()) {
        const wst = this._spatialWsState?.get(wsId);
        let curX = 0, curZ = 0, lift = 0, curOp = 1.0;
        if (wst) {
          curX = wst.curX;
          curZ = wst.curZ;
          lift = wst.curLift;
          curOp = wst.curOp;
        } else if (this.store.getWorkshopExplodeOffsetMm) {
          const wOff = this.store.getWorkshopExplodeOffsetMm(wsId);
          curX = wOff.dx * MM_TO_M;
          curZ = wOff.dy * MM_TO_M;
        }
        wsGrp.position.set(curX, lift * 0.32, curZ + lift * 0.22);
        this._setLevelPickerOpacityFast(wsGrp, curOp);
      }
    }

    this.syncPartGroupsSpatialVisibility();

    if (this._elevShaftExtensions?.length) {
      const allowShaftExt = !this.store.floorPickerOpen && prog < 0.03;
      for (let i = 0; i < this._elevShaftExtensions.length; i++) {
        const ext = this._elevShaftExtensions[i];
        if (!ext) continue;
        const lowLv = ext.userData?.lowerLevelId || 'lv-1';
        const lowSt = this._spatialLvState?.get(lowLv);
        const lowShown = lowSt ? (lowSt.curOp > 0.05) : (this.store.isLevelShown ? this.store.isLevelShown(lowLv) : true);
        ext.visible = allowShaftExt && lowShown;
      }
    }

    // Lưới tọa độ tầng đang chọn bám đúng theo cao độ lò xo của tầng đó
    if (this.activeFloorGuideGroup && this.activeFloorGuideGroup.visible) {
      const actLvId = this.store.activeLevelId || 'lv-1';
      const st = this._spatialLvState?.get(actLvId);
      this.activeFloorGuideGroup.position.y = st ? st.curY : 0;
    }

    const isWsScope = this.store.spatialScopeMode === 'workshop';
    const minSimVisOp = this.store.floorPickerOpen ? 0.02 : 0.24;
    const syncSimChild = (m, hideIfHidden = true) => {
      if (!m.userData?.levelId || !Number.isFinite(m.userData.baseRealY)) return;
      if (m.userData._isInstSimSpatialGroup && m.userData._hasActiveSimEntries === false) {
        m.visible = false;
        return;
      }
      const lvId = m.userData.levelId;
      const lst = this._spatialLvState?.get(lvId);
      const expM = lst ? lst.curY : ((this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(lvId) : 0) * MM_TO_M);
      const lLift = lst ? lst.curLift : 0;
      const wsId = (isWsScope ? m.userData.workshopId : null) || null;
      const wst = wsId ? this._spatialWsState?.get(wsId) : null;
      let wx = 0, wz = 0, wLift = 0;
      if (wst) {
        wx = wst.curX; wz = wst.curZ; wLift = wst.curLift;
      } else if (wsId && this.store.getWorkshopExplodeOffsetMm) {
        const wOff = this.store.getWorkshopExplodeOffsetMm(wsId);
        wx = wOff.dx * MM_TO_M; wz = wOff.dy * MM_TO_M;
      }
      if (Number.isFinite(m.userData.baseRealX)) m.position.x = m.userData.baseRealX + wx;
      m.position.y = m.userData.baseRealY + expM + lLift * 0.34 + wLift * 0.32;
      if (Number.isFinite(m.userData.baseRealZ)) m.position.z = m.userData.baseRealZ + wz + lLift * 0.26 + wLift * 0.22;
      if (hideIfHidden) {
        let effOp;
        if (wst) {
          effOp = wst.curOp;
        } else if (lst) {
          effOp = lst.curOp;
        } else {
          const dm = (isWsScope && wsId && this.store.getWorkshopDisplayMode)
            ? this.store.getWorkshopDisplayMode(wsId)
            : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(lvId) : (this.store.isLevelShown?.(lvId) ? 'full' : 'hidden'));
          effOp = dm === 'hidden' ? 0.0 : (dm === 'ghost' ? 0.21 : 1.0);
        }
        m.visible = effOp > minSimVisOp;
      }
    };
    if (this.simGroup?.children?.length) {
      for (const m of this.simGroup.children) {
        if (m.userData?._isInstSimSpatialGroup) {
          syncSimChild(m, true);
        } else if (m.visible) {
          syncSimChild(m, true);
        }
      }
    }
    if (this.crowdSimGroup?.children?.length) {
      for (const m of this.crowdSimGroup.children) {
        syncSimChild(m, true);
      }
    }
    const simDeliv = this.scene?.getObjectByName?.('simDeliveredPallets');
    if (simDeliv?.children?.length) {
      for (const m of simDeliv.children) {
        syncSimChild(m, true);
      }
    }

    if (this._floorPickerMeta && this.floorPickerGroup && this.floorPickerGroup.children.length > 0) {
      const ovAlpha = Math.max(0, Math.min(1, Number(this._spatialOverlayAlpha ?? (this.store.floorPickerOpen ? 1 : 0))));
      this._setLevelPickerOpacityFast(this.floorPickerGroup, ovAlpha);
      if (this.floorPickerGroup.visible) {
        let topY = 4.0;
        for (const [key, meta] of this._floorPickerMeta.entries()) {
          if (key === '__corner_rails__') continue;
          if (meta.kind === 'level') {
            const lst = this._spatialLvState?.get(meta.levelId);
            const expM = lst ? lst.curY : ((this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(meta.levelId) : 0) * MM_TO_M);
            const lift = lst ? lst.curLift : 0;
            meta.plateGrp.position.y = meta.realY + expM + lift * 0.34;
            meta.plateGrp.position.z = lift * 0.26;
            if (meta.hoverRim) meta.hoverRim.visible = lift > 0.02;
            if (meta.activeRim) meta.activeRim.visible = lift <= 0.55;
            topY = Math.max(topY, meta.plateGrp.position.y);
          } else if (meta.kind === 'workshop') {
            const lst = this._spatialLvState?.get(meta.levelId);
            const wst = this._spatialWsState?.get(meta.workshopId);
            const expM = lst ? lst.curY : ((this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(meta.levelId) : 0) * MM_TO_M);
            const wx = wst ? wst.curX : 0;
            const wz = wst ? wst.curZ : 0;
            const lift = wst ? wst.curLift : 0;
            meta.plateGrp.position.set(wx, meta.realY + expM + lift * 0.32, wz + lift * 0.22);
            if (meta.hoverRim) meta.hoverRim.visible = lift > 0.02;
            if (meta.activeRim) meta.activeRim.visible = lift <= 0.55;
            topY = Math.max(topY, meta.plateGrp.position.y);
          } else if (meta.kind === 'add_level') {
            const addLift = (meta.hoverWeight || 0) * prog * 0.24;
            const addStoryBase = Number.isFinite(meta.maxStoryIdx) ? meta.maxStoryIdx : meta.levelCount;
            meta.plateGrp.position.y = meta.realY + addStoryBase * 4.8 * prog + addLift;
            meta.plateGrp.position.z = (meta.hoverWeight || 0) * prog * 0.18;
            if (meta.hoverRim) meta.hoverRim.visible = (meta.hoverWeight || 0) > 0.02;
            topY = Math.max(topY, meta.plateGrp.position.y);
          }
        }
        const rails = this._floorPickerMeta.get('__corner_rails__')?.railLines;
        if (rails) {
          rails.scale.y = Math.max(3.5, topY);
          rails.computeLineDistances?.();
        }
      }
    }

    // Bỏ updateMatrixWorld(true) dư thừa trên mỗi khung hình Spring (renderer tự đồng bộ ma trận trước render)
    this.requestRender();
  }

  setFloorPickerHover(hitTarget = null) {
    this._floorPickerHovered = hitTarget || null;
    if (!this.store?.floorPickerOpen || !this._floorPickerMeta) return;

    const hovKind = hitTarget?.kind || null;
    const hovLvId = hovKind === 'level' ? hitTarget.levelId : null;
    const hovWsId = hovKind === 'workshop' ? hitTarget.workshopId : null;
    const nextKey = hovKind === 'level'
      ? `level:${hovLvId}`
      : hovKind === 'workshop'
        ? `workshop:${hovWsId}`
        : (hovKind === 'add_level' ? 'add_level' : 'none');
    if (nextKey === this._floorPickerHoverKey) return;
    this._floorPickerHoverKey = nextKey;

    const addMeta = this._floorPickerMeta.get('__add_level__');
    if (addMeta?.addFillMat) {
      addMeta.addFillMat.opacity = hovKind === 'add_level' ? 0.26 : 0.09;
    }

    this._startFloorPickerHoverSpring();
  }

  _startFloorPickerHoverSpring() {
    this.syncSpatialVisualState({ immediate: typeof requestAnimationFrame !== 'function' });
  }

  syncExplodeOffsetsToScene() {
    this._applySpatialStateToScene();
  }

  animateExplodeProgress(targetVal, durationMs = 520, onDone = null) {
    if (!this.store) { onDone?.(); return; }
    const immediate = typeof requestAnimationFrame !== 'function' || durationMs <= 0;
    this.syncSpatialVisualState({ immediate, onDone });
  }

  /**
   * Căn khung camera chính xác theo hình học Frustum 8 đỉnh của TOÀN BỘ chồng tầng/xưởng đang tách
   * đồng thời GIỮ NGUYÊN góc phương vị ngang hiện tại của người xem (không xoay văng camera sang hướng khác!)
   */
  flyToFloorStackOverview(durationMs = 560) {
    const bf = this._computeBuildingFootprintMm();
    const levels = [...(this.store.factory.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
    const topLv = levels[levels.length - 1] || { id: 'lv-1', elevation: 0, height: 3600 };
    const stepMm = this.store.computeLevelWallTopStepMm
      ? this.store.computeLevelWallTopStepMm(topLv.id)
      : Math.max(2400, Math.round(Number(topLv.height || 3600)));
    const maxStoryIdx = Math.max(1, ...levels.map(l => (this.store.getLevelStoryIndex ? this.store.getLevelStoryIndex(l.id) : 1)));
    const topAddStackMm = Number(topLv.elevation || 0) + stepMm + maxStoryIdx * 4800;
    const isWsMode = this.store.spatialScopeMode === 'workshop';
    const wsPadM = (isWsMode && (this.store.getWorkshops?.()?.length || 0) > 1) ? 4.2 : 0.8;
    const topBoundMm = isWsMode
      ? (Number(topLv.elevation || 0) + stepMm + Math.max(0, maxStoryIdx - 1) * 4800)
      : topAddStackMm;
    const x0 = bf.minX * MM_TO_M - wsPadM;
    const x1 = bf.maxX * MM_TO_M + wsPadM;
    const z0 = bf.minY * MM_TO_M - wsPadM;
    const z1 = bf.maxY * MM_TO_M + wsPadM;
    const y0 = -0.35;
    const y1 = topBoundMm * MM_TO_M + 1.15;

    const tx = (x0 + x1) * 0.5;
    const ty = y0 + (y1 - y0) * 0.47;
    const tz = (z0 + z1) * 0.5;

    // Giữ đúng hướng phương vị ngang (yaw) hiện tại của người dùng với góc nghiêng kiến trúc chuẩn 30° (by = 0.50)
    const viewAng = this._getCurrentViewingAngles();
    const by = 0.50;
    const horizComp = Math.sqrt(Math.max(0.05, 1 - by * by));
    let bx = Math.sin(viewAng.yaw) * horizComp;
    let bz = Math.cos(viewAng.yaw) * horizComp;
    const bLen = Math.hypot(bx, by, bz) || 1;
    bx /= bLen; bz /= bLen;

    let rx = bz, ry = 0, rz = -bx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen; ry /= rLen; rz /= rLen;
    const ux = by * rz - bz * ry;
    const uy = bz * rx - bx * rz;
    const uz = bx * ry - by * rx;

    const fovRad = ((this.perspCamera?.fov || 42) * Math.PI) / 180;
    const tanY = Math.tan(fovRad * 0.5);
    // Dùng kích thước viewport / tỉ lệ camera đã lưu trong resize() để tránh ép Chrome tính lại bố cục (ForcedStyleAndLayout) ngay lúc mở Tầng!
    const aspect = (this._viewportW > 80 && this._viewportH > 80)
      ? (this._viewportW / this._viewportH)
      : (this.perspCamera?.aspect || 1.55);
    const tanX = tanY * aspect;
    const safeTanX = Math.max(0.22, tanX * 0.67);
    const safeTanY = Math.max(0.18, tanY * 0.73);

    let reqDistM = 12.0;
    for (const px of [x0, x1]) {
      for (const py of [y0, y1]) {
        for (const pz of [z0, z1]) {
          const dx = px - tx;
          const dy = py - ty;
          const dz = pz - tz;
          const camX = dx * rx + dy * ry + dz * rz;
          const camY = dx * ux + dy * uy + dz * uz;
          const camZ = dx * bx + dy * by + dz * bz;
          reqDistM = Math.max(
            reqDistM,
            camZ + Math.abs(camX) / safeTanX,
            camZ + Math.abs(camY) / safeTanY
          );
        }
      }
    }

    const panShiftM = -reqDistM * safeTanX * 0.04;
    const finalTx = tx + rx * panShiftM;
    const finalTy = ty + ry * panShiftM;
    const finalTz = tz + rz * panShiftM;

    const camXm = finalTx + bx * reqDistM;
    const camYm = finalTy + by * reqDistM;
    const camZm = finalTz + bz * reqDistM;

    const targetMm = {
      x: Math.round(finalTx * 1000),
      y: Math.round(finalTz * 1000),
      z: Math.round(finalTy * 1000)
    };
    const posMm = {
      x: Math.round(camXm * 1000),
      y: Math.round(camZm * 1000),
      z: Math.round(camYm * 1000)
    };
    this.flyToPoseMm(posMm, targetMm, durationMs, {
      orthoHalfH: Math.max(10, reqDistM * tanY * 1.05)
    });
  }

  flyToLevelFocus(levelId, durationMs = 560) {
    const summary = this.getFloorPickerSummary(levelId);
    const b = summary?.boundsMm || this._computeBuildingFootprintMm();
    const realElevMm = this.store.getLevelRealElevationMm
      ? this.store.getLevelRealElevationMm(levelId)
      : this.store.getLevelElevationMm(levelId);
    const span = Math.max(9000, (b.maxX - b.minX), (b.maxY - b.minY));
    const dist = Math.max(10500, span * 0.96);
    const viewAng = this._getCurrentViewingAngles();
    const cosP = Math.cos(viewAng.pitch);
    const sinP = Math.sin(viewAng.pitch);
    const target = {
      x: b.cx,
      y: b.cy,
      z: realElevMm + 700
    };
    const pos = {
      x: Math.round(target.x + Math.sin(viewAng.yaw) * cosP * dist),
      y: Math.round(target.y + Math.cos(viewAng.yaw) * cosP * dist),
      z: Math.round(target.z + sinP * dist)
    };
    this.flyToPoseMm(pos, target, durationMs);
  }

  flyToWorkshopFocus(workshopId, durationMs = 540) {
    const ws = this.store?.getWorkshopById ? this.store.getWorkshopById(workshopId) : null;
    if (!ws) {
      this.flyToLevelFocus(this.store?.activeLevelId || 'lv-1', durationMs);
      return;
    }
    const realElevMm = this.store.getLevelRealElevationMm
      ? this.store.getLevelRealElevationMm(ws.levelId)
      : this.store.getLevelElevationMm(ws.levelId);
    const span = Math.max(7000, ws.w, ws.d);
    const dist = Math.max(9600, span * 1.02);
    const viewAng = this._getCurrentViewingAngles();
    const cosP = Math.cos(viewAng.pitch);
    const sinP = Math.sin(viewAng.pitch);
    const target = {
      x: ws.cx,
      y: ws.cy,
      z: realElevMm + 650
    };
    const pos = {
      x: Math.round(target.x + Math.sin(viewAng.yaw) * cosP * dist),
      y: Math.round(target.y + Math.cos(viewAng.yaw) * cosP * dist),
      z: Math.round(target.z + sinP * dist)
    };
    this.flyToPoseMm(pos, target, durationMs);
  }

  rebuildScene() {
    if (this._glbRebuildTimer) {
      clearTimeout(this._glbRebuildTimer);
      this._glbRebuildTimer = null;
    }
    if (this.mode === 'three') {
      const started = this._perf && performance.now();
      this._buildThreeFactory();
      if (this._perf) {
        this._perf.rebuilds++;
        this._perf.buildMs = performance.now() - started;
      }
      if (this._spotlightLineKey) this._applyLineSpotlight();
      this._applyFloatingLabelsVisibility();
    }
    this.requestRender();
  }

  _computeTargetDpr(interactive = false) {
    const tier = this._getGraphicsTier();
    const isHeavyMultiFloor = (this.store?.factory?.parts?.length || 0) >= 220;
    const i5Cap = (this._isIntegratedGpu || isHeavyMultiFloor) ? 1.18 : 1.5;
    const maxDpr = tier === 'eco' ? 1.12 : (tier === 'ultra' ? 1.75 : i5Cap);
    const baseDpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, maxDpr);
    if (
      interactive &&
      !this._recordingSizeLock &&
      !this._postRenderHook &&
      tier !== 'ultra' &&
      (this._isIntegratedGpu || isHeavyMultiFloor)
    ) {
      const dragCap = this._isIntegratedGpu ? 0.88 : 0.96;
      return Math.max(0.85, Math.min(baseDpr, dragCap));
    }
    return baseDpr;
  }

  _setInteractiveCameraMotion(active) {
    if (this._recordingSizeLock || this._postRenderHook) {
      this._clearInteractiveDprTimer();
      this._interactiveDprActive = false;
      return;
    }
    const nextActive = Boolean(active);
    if (this._interactiveDprActive === nextActive && nextActive) return;
    this._interactiveDprActive = nextActive;
    if (this.mode !== 'three' || !this.renderer || !this.canvas) return;
    const targetDpr = this._computeTargetDpr(nextActive);
    const curDpr = typeof this.renderer.getPixelRatio === 'function' ? this.renderer.getPixelRatio() : targetDpr;
    let resized = false;
    if (Math.abs(curDpr - targetDpr) > 0.015) {
      let vw = this._viewportW;
      let vh = this._viewportH;
      if (!(vw > 0 && vh > 0)) {
        const rect = this.canvas.getBoundingClientRect();
        vw = rect.width;
        vh = rect.height;
      }
      if (vw > 0 && vh > 0) {
        this.renderer.setPixelRatio(targetDpr);
        this.renderer.setSize(vw, vh, false);
        resized = true;
      }
    }
    if (!nextActive) {
      this.markShadowDirty();
    }
    if (resized && !this._externalPaused && this.scene && this.camera) {
      // Vẽ đồng bộ ngay sau setSize để backbuffer WebGL không bao giờ bị xóa đen dù chỉ 1 khung hình
      this.renderer.render(this.scene, this.camera);
      this._postRenderHook?.();
    } else if (!nextActive) {
      this.requestRender();
    }
  }

  _clearInteractiveDprTimer() {
    if (this._interactiveDprTimer) {
      clearTimeout(this._interactiveDprTimer);
      this._interactiveDprTimer = null;
    }
  }

  _scheduleInteractiveDprRestore(delayMs = 140) {
    this._clearInteractiveDprTimer();
    if (this._recordingSizeLock || this._postRenderHook) {
      this._interactiveDprActive = false;
      return;
    }
    this._interactiveDprTimer = setTimeout(() => {
      this._interactiveDprTimer = null;
      this._setInteractiveCameraMotion(false);
    }, delayMs);
  }

  resize() {
    if (this._recordingSizeLock && this.mode === 'three' && this.renderer) {
      const { w, h } = this._recordingSizeLock;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      if (this.perspCamera) {
        this.perspCamera.aspect = w / h;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.orthoCamera) this._updateOrthoFrustum();
      this.requestRender();
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this._viewportW = rect.width;
    this._viewportH = rect.height;
    const dpr = this._computeTargetDpr(Boolean(this._interactiveDprActive));

    if (this.mode === 'three' && this.renderer) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(rect.width, rect.height, false);
      if (this.perspCamera) {
        this.perspCamera.aspect = rect.width / rect.height;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.orthoCamera) {
        this._updateOrthoFrustum();
      }
      if (!this._externalPaused && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
        this._postRenderHook?.();
        this._perf?.frame(this.renderer);
        return;
      }
    } else if (this.mode === 'fallback' && this.ctx2d) {
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.requestRender();
  }

  setSimulationTickCallback(fn) {
    this._simCallback = fn;
  }

  setPreRenderHook(fn) {
    this._preRenderHook = typeof fn === 'function' ? fn : null;
  }

  setPostRenderHook(fn) {
    const nextHook = typeof fn === 'function' ? fn : null;
    if (nextHook && this._interactiveDprActive) {
      this._clearInteractiveDprTimer();
      this._setInteractiveCameraMotion(false);
    }
    this._postRenderHook = nextHook;
  }

  renderNowForRecorder() {
    if (this.mode === 'three' && this.renderer && this.scene && this.camera) {
      this.markShadowDirty();
      this.renderer.render(this.scene, this.camera);
      this._postRenderHook?.();
    } else if (this.mode === 'fallback') {
      this._renderFallback3D();
      this._postRenderHook?.();
    }
  }

  lockRecordingResolution(width = 1920, height = 1080) {
    this._clearInteractiveDprTimer();
    this._interactiveDprActive = false;
    const w = Math.max(2, Math.floor(Number(width) || 1920) & ~1);
    const h = Math.max(2, Math.floor(Number(height) || 1080) & ~1);
    this._recordingSizeLock = { w, h };
    if (this.canvas && typeof window !== 'undefined') {
      const parent = this.canvas.parentElement;
      const boxW = Math.max(2, parent?.clientWidth || window.innerWidth || w);
      const boxH = Math.max(2, parent?.clientHeight || window.innerHeight || h);
      const targetAspect = w / h;
      const boxAspect = boxW / boxH;
      let cssW = boxW;
      let cssH = boxH;
      if (Math.abs(boxAspect - targetAspect) > 0.015) {
        if (boxAspect > targetAspect) {
          cssH = boxH;
          cssW = Math.round(boxH * targetAspect);
        } else {
          cssW = boxW;
          cssH = Math.round(boxW / targetAspect);
        }
        this.canvas.style.width = `${cssW}px`;
        this.canvas.style.height = `${cssH}px`;
        this.canvas.style.left = `${Math.round((boxW - cssW) * 0.5)}px`;
        this.canvas.style.top = `${Math.round((boxH - cssH) * 0.5)}px`;
        this.canvas.classList.add('is-aspect-recording');
      }
    }
    if (this.mode === 'three' && this.renderer) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, h, false);
      if (this.perspCamera) {
        this.perspCamera.aspect = w / h;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.orthoCamera) this._updateOrthoFrustum();
      this.renderNowForRecorder();
    } else if (this.mode === 'fallback' && this.ctx2d) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.renderNowForRecorder();
    }
    return { width: w, height: h };
  }

  unlockRecordingResolution() {
    this._clearInteractiveDprTimer();
    this._interactiveDprActive = false;
    if (!this._recordingSizeLock) return;
    this._recordingSizeLock = null;
    if (this.canvas) {
      this.canvas.style.width = '';
      this.canvas.style.height = '';
      this.canvas.style.left = '';
      this.canvas.style.top = '';
      this.canvas.classList.remove('is-aspect-recording');
    }
    this.resize();
  }

  isSimLoopActive() {
    return Boolean(this._simRaf);
  }

  setExternalPaused(paused) {
    const next = Boolean(paused);
    if (next === Boolean(this._externalPaused)) return;
    this._externalPaused = next;
    if (next) {
      this._wasSimLoopBeforeExternalPause = Boolean(this._simRaf);
      if (this._simRaf) {
        cancelAnimationFrame(this._simRaf);
        this._simRaf = null;
      }
      if (this._rafId) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    } else {
      const shouldResumeSim = Boolean(this._wasSimLoopBeforeExternalPause);
      this._wasSimLoopBeforeExternalPause = false;
      if (shouldResumeSim) {
        this.startSimLoop();
      } else {
        this.requestRender();
      }
    }
  }

  startSimLoop() {
    if (this._externalPaused) {
      this._wasSimLoopBeforeExternalPause = true;
      return;
    }
    if (this._simRaf) return;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._simConsecErrors = 0;
    this._simLastTs = performance.now();
    const tick = (now) => {
      if (!this._simRaf) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this._simLastTs) * 0.001));
      this._simLastTs = now;
      try {
        const started = this._perf && performance.now();
        this._simCallback?.(dt);
        if (this._perf) this._perf.simMs = performance.now() - started;
        // Gộp cập nhật camera Trình chiếu vào đúng 1 khung hình duy nhất trước khi render -> tuyệt đối không Double-Render!
        this._preRenderHook?.(dt, now);
        if (this.mode === 'three' && this.renderer) {
          if (this.renderer.shadowMap.enabled) {
            this._simShadowFrame = (this._simShadowFrame || 0) + 1;
            const isRecording = Boolean(this._recordingSizeLock || this._postRenderHook);
            const tier = this._getGraphicsTier();
            const shadowMod = isRecording
              ? (tier === 'ultra' ? 1 : 2)
              : (tier === 'ultra' ? 4 : (this._isIntegratedGpu ? 8 : 6));
            if (this._simShadowFrame % shadowMod === 0) {
              this.renderer.shadowMap.needsUpdate = true;
            }
          }
          this.renderer.render(this.scene, this.camera);
          this._postRenderHook?.();
          this._perf?.frame(this.renderer, true);
        }
        this._simConsecErrors = 0;
      } catch (err) {
        this._simConsecErrors = (this._simConsecErrors || 0) + 1;
        const errNow = performance.now();
        if (!this._lastSimErrLogTs || errNow - this._lastSimErrLogTs > 2000) {
          this._lastSimErrLogTs = errNow;
          console.warn('[Scene3D] Lỗi khung hình mô phỏng đã được cô lập an toàn:', err);
        }
        if (this._simConsecErrors >= 10) {
          this.stopSimLoop();
          return;
        }
      } finally {
        if (this._simRaf) {
          this._simRaf = requestAnimationFrame(tick);
        }
      }
    };
    this._simRaf = requestAnimationFrame(tick);
  }

  stopSimLoop() {
    this._wasSimLoopBeforeExternalPause = false;
    if (this._simRaf) {
      cancelAnimationFrame(this._simRaf);
      this._simRaf = null;
    }
    this.requestRender();
  }

  requestRender() {
    if (this._externalPaused) return;
    // Nếu vòng lặp mô phỏng 60fps đang chạy -> khung hình tiếp theo đã tự render 1 lần duy nhất, KHÔNG vẽ chồng lần 2!
    if (this._simRaf) return;
    if (this._rafId) return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = null;
      if (this.mode === 'three' && this.renderer) {
        this.renderer.render(this.scene, this.camera);
        this._postRenderHook?.();
        this._perf?.frame(this.renderer);
      } else if (this.mode === 'fallback') {
        this._renderFallback3D();
        this._postRenderHook?.();
      }
    });
  }

  captureScreenshotDataUrl() {
    if (this.mode === 'three' && this.renderer) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this._renderFallback3D();
    }
    return this.canvas.toDataURL('image/png');
  }

  /**
   * Xuất ảnh chụp Studio độ phân giải 2K QHD (2560×1440) sắc nét phục vụ báo cáo / trình chiếu!
   */
  captureHighResStudioPng(targetW = 2560, targetH = 1440) {
    if (this.mode !== 'three' || !this.renderer || !this.camera) {
      return this.captureScreenshotDataUrl();
    }
    const prevW = this.canvas.width;
    const prevH = this.canvas.height;
    const prevDpr = this.renderer.getPixelRatio();
    const prevAspect = this.perspCamera ? this.perspCamera.aspect : 1.5;
    const prevShadows = this.renderer.shadowMap.enabled;
    const prevKeyCast = this.keyLight ? this.keyLight.castShadow : false;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);
      if (this.perspCamera) {
        this.perspCamera.aspect = targetW / targetH;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.orthoCamera) this._updateOrthoFrustum();
      this.renderer.shadowMap.enabled = true;
      if (this.keyLight) this.keyLight.castShadow = true;
      this._fitShadowCameraToFactory(true);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return this.canvas.toDataURL('image/png');
    } finally {
      this.renderer.shadowMap.enabled = prevShadows;
      if (this.keyLight) this.keyLight.castShadow = prevKeyCast;
      this._fitShadowCameraToFactory(false);
      const restoreDpr = this._recordingSizeLock ? 1 : prevDpr;
      this.renderer.setPixelRatio(restoreDpr);
      const rect = this.canvas.getBoundingClientRect();
      const restoreW = this._recordingSizeLock?.w || rect.width || prevW;
      const restoreH = this._recordingSizeLock?.h || rect.height || prevH;
      this.renderer.setSize(restoreW, restoreH, false);
      if (this.perspCamera) {
        this.perspCamera.aspect = this._recordingSizeLock ? (restoreW / Math.max(1, restoreH)) : prevAspect;
        this.perspCamera.updateProjectionMatrix();
      }
      if (this.orthoCamera) this._updateOrthoFrustum();
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
    }
  }

  async export3DBlob() {
    if (this.mode === 'three' && this.rootGroup) {
      try {
        const mod = await import('../lib/GLTFExporter.js');
        const exporter = new mod.GLTFExporter();
        const hiddenUnderlays = [];
        if (this._blueprintUnderlayGroups?.size) {
          for (const uGrp of this._blueprintUnderlayGroups.values()) {
            if (uGrp && uGrp.visible) {
              uGrp.visible = false;
              hiddenUnderlays.push(uGrp);
            }
          }
        }
        let glbBuffer;
        try {
          glbBuffer = await new Promise((resolve, reject) => {
            exporter.parse(
              this.rootGroup,
              (result) => resolve(result),
              (err) => reject(err),
              { binary: true }
            );
          });
        } finally {
          for (const uGrp of hiddenUnderlays) uGrp.visible = true;
        }
        return {
          blob: new Blob([glbBuffer], { type: 'model/gltf-binary' }),
          ext: 'glb'
        };
      } catch (_) {
        // Nếu offline không nạp được GLTFExporter -> xuất sang chuẩn Wavefront .OBJ phổ quát!
      }
    }
    return {
      blob: new Blob([this._generateWavefrontOBJ()], { type: 'text/plain;charset=utf-8' }),
      ext: 'obj'
    };
  }

  _generateWavefrontOBJ() {
    const lines = ['# Web Factory CAD 3D Export (Units: meters)'];
    let vOffset = 1;

    for (const p of this.store.factory.parts) {
      if (this.store.getPartDisplayState(p) !== 'full') continue;
      lines.push(`o ${p.code}_${p.id}`);
      const rad = degToRad(p.rotDeg || 0);
      const c = Math.cos(rad), s = Math.sin(rad);
      const hl = p.l * 0.5 * MM_TO_M, hw = p.w * 0.5 * MM_TO_M;
      const y0 = (p.z || 0) * MM_TO_M, y1 = (p.z + p.h) * MM_TO_M;
      const cx = p.x * MM_TO_M, cz = p.y * MM_TO_M;

      const base = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([lx, lz]) => ({
        x: cx + lx * c - lz * s,
        z: cz + lx * s + lz * c
      }));

      for (const b of base) lines.push(`v ${b.x.toFixed(4)} ${y0.toFixed(4)} ${b.z.toFixed(4)}`);
      for (const b of base) lines.push(`v ${b.x.toFixed(4)} ${y1.toFixed(4)} ${b.z.toFixed(4)}`);

      const o = vOffset;
      lines.push(
        `f ${o} ${o + 1} ${o + 2} ${o + 3}`,
        `f ${o + 4} ${o + 5} ${o + 6} ${o + 7}`,
        `f ${o} ${o + 1} ${o + 5} ${o + 4}`,
        `f ${o + 1} ${o + 2} ${o + 6} ${o + 5}`,
        `f ${o + 2} ${o + 3} ${o + 7} ${o + 6}`,
        `f ${o + 3} ${o} ${o + 4} ${o + 7}`
      );
      vOffset += 8;
    }
    return lines.join('\n');
  }
}
