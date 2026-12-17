// ==========================================================================
// Quản lý Bộ lọc "Muốn Show phần nào thì Show phần đó" (Isolate, X-Ray & Tour)
// ==========================================================================

import { uid } from '../core/schema.js';

function resolveSlabVisibilityState(store, slab) {
  if (!store || !slab) return 'hidden';
  const baseState = typeof store.getSlabDisplayState === 'function'
    ? store.getSlabDisplayState(slab)
    : (store.isLevelShown?.(slab.levelId || 'lv-1') ? 'full' : 'hidden');
  if (baseState === 'hidden') return 'hidden';

  const iso = store.isolateTarget;
  if (!iso) return baseState;
  if (iso.kind === 'level') {
    const match = (slab.levelId || 'lv-1') === iso.id;
    if (!match) return store.xrayMode ? 'ghost' : 'hidden';
  } else if (iso.kind === 'workshop') {
    const wsId = typeof store.resolveWorkshopIdForSlab === 'function'
      ? store.resolveWorkshopIdForSlab(slab)
      : (slab.workshopId || slab.id);
    if (wsId !== iso.id) return store.xrayMode ? 'ghost' : 'hidden';
  }
  return baseState;
}

/**
 * Tính khung bao 3D (Bounding Box theo mm) của các thiết bị & mặt sàn đang được Show ('full')
 * để Camera tự động bay tới đóng khung vừa vặn khu vực đó (hỗ trợ đa tầng & xưởng đơn độc lập trên Tầng 2+)
 */
export function computeVisibleBounds(store, onlySelected = false) {
  const allParts = store?.factory?.parts || [];
  const allSlabs = store?.factory?.slabs || [];
  const parts = onlySelected
    ? (typeof store?.getSelectedParts === 'function' ? store.getSelectedParts() : [])
    : allParts.filter(p => store.getPartDisplayState(p) === 'full');

  const iso = store?.isolateTarget || null;
  const subFloorIsolate = !onlySelected && iso && (iso.kind === 'part' || iso.kind === 'line' || iso.kind === 'zone') && parts.length > 0;

  let slabs = [];
  if (onlySelected) {
    if (!parts.length && store?.selectedSlabId) {
      const selSlab = allSlabs.find(s => s && s.id === store.selectedSlabId);
      if (selSlab) slabs = [selSlab];
    }
  } else if (!subFloorIsolate) {
    slabs = allSlabs.filter(s => resolveSlabVisibilityState(store, s) === 'full');
    if (!slabs.length && !parts.length) {
      slabs = allSlabs.filter(s => resolveSlabVisibilityState(store, s) !== 'hidden');
    }
  }

  if (!parts.length && !slabs.length) {
    if (store?.spatialScopeMode === 'workshop' && typeof store.getActiveWorkshop === 'function') {
      const actWs = store.getActiveWorkshop();
      if (actWs) {
        const lvZ = store.getLevelElevationMm ? store.getLevelElevationMm(actWs.levelId || 'lv-1') : 0;
        const wOff = store.getWorkshopExplodeOffsetMm ? store.getWorkshopExplodeOffsetMm(actWs.id) : null;
        const dx = wOff?.dx || 0;
        const dy = wOff?.dy || 0;
        return {
          minX: actWs.minX + dx,
          maxX: actWs.maxX + dx,
          minY: actWs.minY + dy,
          maxY: actWs.maxY + dy,
          minZ: lvZ,
          maxZ: lvZ + 5000,
          cx: actWs.cx + dx,
          cy: actWs.cy + dy,
          cz: lvZ + 1200,
          span: Math.max(6000, actWs.w, actWs.d)
        };
      }
    }
    const width = store?.factory?.meta?.width || 24000;
    const depth = store?.factory?.meta?.depth || 16000;
    const activeLvId = store?.activeLevelId || store?.factory?.levels?.[0]?.id || 'lv-1';
    const activeLvZ = store?.getLevelElevationMm ? store.getLevelElevationMm(activeLvId) : 0;
    return {
      minX: 0, maxX: width,
      minY: 0, maxY: depth,
      minZ: activeLvZ, maxZ: activeLvZ + 5000,
      cx: width * 0.5,
      cy: depth * 0.5,
      cz: activeLvZ + 1200,
      span: Math.max(width, depth)
    };
  }

  const isWsScope = store?.spatialScopeMode === 'workshop';
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (const s of slabs) {
    const lvId = s.levelId || 'lv-1';
    const lvZ = store.getLevelElevationMm ? store.getLevelElevationMm(lvId) : 0;
    const wsId = typeof store.resolveWorkshopIdForSlab === 'function'
      ? store.resolveWorkshopIdForSlab(s)
      : (s.workshopId || s.id);
    const wOff = (isWsScope && typeof store.getWorkshopExplodeOffsetMm === 'function')
      ? store.getWorkshopExplodeOffsetMm(wsId)
      : null;
    const sx0 = s.x + (wOff?.dx || 0);
    const sy0 = s.y + (wOff?.dy || 0);
    if (sx0 < minX) minX = sx0;
    if (sx0 + s.w > maxX) maxX = sx0 + s.w;
    if (sy0 < minY) minY = sy0;
    if (sy0 + s.d > maxY) maxY = sy0 + s.d;
    if (lvZ < minZ) minZ = lvZ;
    if (lvZ + 1000 > maxZ) maxZ = lvZ + 1000;
  }

  for (const p of parts) {
    const lvId = p.levelId || 'lv-1';
    const lvZ = store.getLevelElevationMm ? store.getLevelElevationMm(lvId) : 0;
    const pOff = (isWsScope && typeof store.getSpatialPointExplodeOffsetMm === 'function')
      ? store.getSpatialPointExplodeOffsetMm(lvId, p.x, p.y)
      : null;
    const px = p.x + (pOff?.dx || 0);
    const py = p.y + (pOff?.dz || 0);
    const halfL = (p.l || 0) * 0.5;
    const halfW = (p.w || 0) * 0.5;
    const r = Math.max(halfL, halfW);
    const baseZ = lvZ + (p.z || 0);
    const topZ = baseZ + (p.h || 0);
    if (px - r < minX) minX = px - r;
    if (px + r > maxX) maxX = px + r;
    if (py - r < minY) minY = py - r;
    if (py + r > maxY) maxY = py + r;
    if (baseZ < minZ) minZ = baseZ;
    if (topZ > maxZ) maxZ = topZ;
  }

  if (!Number.isFinite(minZ)) minZ = 0;
  if (!Number.isFinite(maxZ) || maxZ < minZ + 1000) maxZ = minZ + 1000;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = minZ + (maxZ - minZ) * 0.35;
  const span = Math.max(6000, maxX - minX, maxY - minY);

  return { minX, maxX, minY, maxY, minZ, maxZ, cx, cy, cz, span };
}

export function describeIsolateTarget(store) {
  const t = store?.isolateTarget;
  if (!t) return null;
  if (t.kind === 'zone') {
    const z = (store.factory?.zones || []).find(x => x.id === t.id);
    return `Khu xưởng: ${z ? z.name : t.id}`;
  }
  if (t.kind === 'line') {
    const l = (store.factory?.lines || []).find(x => x.id === t.id);
    return `Dây chuyền: ${l ? l.name : t.id}`;
  }
  if (t.kind === 'level') {
    const lv = (store.factory?.levels || []).find(x => x.id === t.id);
    return `Tầng: ${lv ? lv.name : t.id}`;
  }
  if (t.kind === 'workshop') {
    const ws = typeof store.getWorkshopById === 'function' ? store.getWorkshopById(t.id) : null;
    const wsName = ws ? (ws.customName || `Xưởng ${ws.indexOnLevel}`) : t.id;
    return `Xưởng: ${wsName}`;
  }
  if (t.kind === 'part') {
    const p = (store.factory?.parts || []).find(x => x.id === t.id);
    return `Thiết bị: ${p ? p.name : t.id}`;
  }
  return 'Khu vực chọn';
}

export function createBookmarkFromCurrentView(store, scene3d, customName) {
  const pose = scene3d.getCameraPoseMm();
  const bm = {
    id: uid('bm'),
    name: customName || (describeIsolateTarget(store) || `Góc nhìn #${(store.factory.bookmarks?.length || 0) + 1}`),
    isolateTarget: store.isolateTarget ? { ...store.isolateTarget } : null,
    activeLevelId: store.activeLevelId || 'lv-1',
    spatialScopeMode: store.spatialScopeMode || 'level',
    activeWorkshopId: store.spatialScopeMode === 'workshop' ? (store.activeWorkshopId || null) : null,
    camPos: pose.camPos,
    camTarget: pose.camTarget
  };
  store.factory.bookmarks = store.factory.bookmarks || [];
  store.factory.bookmarks.push(bm);
  store.emit('change');
  return bm;
}
