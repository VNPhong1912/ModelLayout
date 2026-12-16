// ==========================================================================
// Quản lý Bộ lọc "Muốn Show phần nào thì Show phần đó" (Isolate, X-Ray & Tour)
// ==========================================================================

import { uid } from '../core/schema.js';

/**
 * Tính khung bao 3D (Bounding Box theo mm) của các thiết bị đang được Show ('full')
 * để Camera tự động bay tới đóng khung vừa vặn khu vực đó
 */
export function computeVisibleBounds(store, onlySelected = false) {
  const parts = onlySelected
    ? store.getSelectedParts()
    : store.factory.parts.filter(p => store.getPartDisplayState(p) === 'full');

  const slabs = onlySelected
    ? []
    : (store.factory.slabs || []).filter(s => store.isLevelShown(s.levelId || 'lv-1'));

  if (!parts.length && !slabs.length) {
    const { width, depth } = store.factory.meta;
    return {
      minX: 0, maxX: width,
      minY: 0, maxY: depth,
      minZ: 0, maxZ: 5000,
      cx: width * 0.5,
      cy: depth * 0.5,
      cz: 1200,
      span: Math.max(width, depth)
    };
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = 0, maxZ = 1000;

  for (const s of slabs) {
    const lvZ = store.getLevelElevationMm ? store.getLevelElevationMm(s.levelId || 'lv-1') : 0;
    if (s.x < minX) minX = s.x;
    if (s.x + s.w > maxX) maxX = s.x + s.w;
    if (s.y < minY) minY = s.y;
    if (s.y + s.d > maxY) maxY = s.y + s.d;
    if (lvZ + 1000 > maxZ) maxZ = lvZ + 1000;
  }

  for (const p of parts) {
    const lvZ = store.getLevelElevationMm ? store.getLevelElevationMm(p.levelId || 'lv-1') : 0;
    const halfL = p.l * 0.5;
    const halfW = p.w * 0.5;
    const r = Math.max(halfL, halfW);
    if (p.x - r < minX) minX = p.x - r;
    if (p.x + r > maxX) maxX = p.x + r;
    if (p.y - r < minY) minY = p.y - r;
    if (p.y + r > maxY) maxY = p.y + r;
    if (lvZ + (p.z || 0) + p.h > maxZ) maxZ = lvZ + (p.z || 0) + p.h;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = maxZ * 0.35;
  const span = Math.max(6000, maxX - minX, maxY - minY);

  return { minX, maxX, minY, maxY, minZ, maxZ, cx, cy, cz, span };
}

export function describeIsolateTarget(store) {
  const t = store.isolateTarget;
  if (!t) return null;
  if (t.kind === 'zone') {
    const z = store.factory.zones.find(x => x.id === t.id);
    return `Khu xưởng: ${z ? z.name : t.id}`;
  }
  if (t.kind === 'line') {
    const l = store.factory.lines.find(x => x.id === t.id);
    return `Dây chuyền: ${l ? l.name : t.id}`;
  }
  if (t.kind === 'part') {
    const p = store.factory.parts.find(x => x.id === t.id);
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
    camPos: pose.camPos,
    camTarget: pose.camTarget
  };
  store.factory.bookmarks = store.factory.bookmarks || [];
  store.factory.bookmarks.push(bm);
  store.emit('change');
  return bm;
}
