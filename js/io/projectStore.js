// ==========================================================================
// Lưu / Mở Dự Án (.factory.json), Xuất AutoCAD (.DXF), Xuất 3D (.GLB/.OBJ)
// ==========================================================================

import { generateFactoryDXF } from './dxfExporter.js';
import { t } from '../core/i18n.js';

function tr(key, fallback) {
  const val = t(key);
  return val && val !== key ? val : fallback;
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isValidGraphObject(g) {
  if (g === undefined || g === null) return true;
  if (!isPlainObject(g)) return false;
  if (g.nodes !== undefined && !Array.isArray(g.nodes)) return false;
  if (g.edges !== undefined && !Array.isArray(g.edges)) return false;
  return true;
}

function invalidProject(msg) {
  return {
    ok: false,
    project: null,
    error: msg || tr('proj_invalid_json', 'Tệp JSON dự án không hợp lệ hoặc bị hỏng cấu trúc')
  };
}

/**
 * Nhận diện nhanh loại tệp JSON khi kéo-thả hoặc mở tệp (không ném ngoại lệ):
 * - `'moi_bridge'`: tệp cầu nối công đoạn MOI (`schema === 'moi_line_bridge_v1'`)
 * - `'layout_feedback'`: tệp phản hồi mô phỏng 3D -> MOI (`schema === 'layout_to_moi_v1'`)
 * - `'moi_machine_lib'`: tệp thư viện máy Inline (`schema === 'fc_moi_machine_lib_v1'`)
 * - `'factory_project'`: dự án mặt bằng 3D `.factory.json` (`Array.isArray(parts)`)
 * - `'unknown_json'` | `'invalid'`
 */
export function detectDroppedJsonKind(rawTextOrObj) {
  const defaultErr = tr('proj_invalid_json', 'Tệp JSON dự án không hợp lệ hoặc bị hỏng cấu trúc');
  let parsed = rawTextOrObj;

  if (typeof rawTextOrObj === 'string') {
    const cleaned = rawTextOrObj.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return { kind: 'invalid', schema: null, data: null, error: defaultErr };
    }
    try {
      parsed = JSON.parse(cleaned);
    } catch (_) {
      return { kind: 'invalid', schema: null, data: null, error: defaultErr };
    }
  }

  if (!isPlainObject(parsed)) {
    return { kind: 'invalid', schema: null, data: null, error: defaultErr };
  }

  if (parsed.schema === 'moi_line_bridge_v1' && Array.isArray(parsed.stations)) {
    return { kind: 'moi_bridge', schema: 'moi_line_bridge_v1', data: parsed, error: null };
  }
  if (parsed.schema === 'layout_to_moi_v1' && Array.isArray(parsed.stations)) {
    return { kind: 'layout_feedback', schema: 'layout_to_moi_v1', data: parsed, error: null };
  }
  if (parsed.schema === 'fc_moi_machine_lib_v1' && Array.isArray(parsed.entries)) {
    return { kind: 'moi_machine_lib', schema: 'fc_moi_machine_lib_v1', data: parsed, error: null };
  }
  if (Array.isArray(parsed.parts)) {
    return {
      kind: 'factory_project',
      schema: typeof parsed.schema === 'string' ? parsed.schema : 'factory_project',
      data: parsed,
      error: null
    };
  }
  return {
    kind: 'unknown_json',
    schema: typeof parsed.schema === 'string' ? parsed.schema : null,
    data: parsed,
    error: null
  };
}

/**
 * Phân tích và kiểm tra hợp lệ tệp/đối tượng dự án `.factory.json` an toàn (không ném ngoại lệ).
 * Trả về `{ ok: true, project, error: null }` hoặc `{ ok: false, project: null, error }`.
 */
export function parseAndValidateProjectJson(rawTextOrObj) {
  const defaultErr = tr('proj_invalid_json', 'Tệp JSON dự án không hợp lệ hoặc bị hỏng cấu trúc');
  let parsed = rawTextOrObj;

  if (typeof rawTextOrObj === 'string') {
    const cleaned = rawTextOrObj.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return invalidProject(defaultErr);
    }
    try {
      parsed = JSON.parse(cleaned);
    } catch (_) {
      return invalidProject(defaultErr);
    }
  }

  if (!isPlainObject(parsed)) {
    return invalidProject(defaultErr);
  }

  if (parsed.schema === 'moi_line_bridge_v1' && Array.isArray(parsed.stations)) {
    return {
      ok: false,
      project: null,
      isMoiBridge: true,
      kind: 'moi_bridge',
      moiPayload: parsed,
      error: tr(
        'moi_bridge_json_detected',
        'Tệp cầu nối dữ liệu MOI (.moilink.json) — mở bằng trình Đồng bộ MOI → 3D'
      )
    };
  }

  if (
    parsed.version !== undefined &&
    typeof parsed.version !== 'string' &&
    typeof parsed.version !== 'number'
  ) {
    return invalidProject(defaultErr);
  }

  if (parsed.meta !== undefined && parsed.meta !== null && !isPlainObject(parsed.meta)) {
    return invalidProject(defaultErr);
  }

  if (!Array.isArray(parsed.parts)) {
    return invalidProject(defaultErr);
  }
  for (const part of parsed.parts) {
    if (!isPlainObject(part)) {
      return invalidProject(defaultErr);
    }
  }

  const hasZones = parsed.zones !== undefined;
  const hasLevels = parsed.levels !== undefined;
  const hasMeta = isPlainObject(parsed.meta);
  if (hasZones && !Array.isArray(parsed.zones)) {
    return invalidProject(defaultErr);
  }
  if (hasLevels && !Array.isArray(parsed.levels)) {
    return invalidProject(defaultErr);
  }
  if (!hasZones && !hasLevels && !hasMeta) {
    return invalidProject(defaultErr);
  }

  if (hasZones) {
    for (const z of parsed.zones) {
      if (!isPlainObject(z)) return invalidProject(defaultErr);
    }
  }
  if (hasLevels) {
    for (const lv of parsed.levels) {
      if (!isPlainObject(lv)) return invalidProject(defaultErr);
    }
  }

  const optionalArrayKeys = [
    'lines',
    'paths',
    'slabs',
    'floorMarkings',
    'floorTiles',
    'assemblies',
    'customCatalog',
    'bookmarks'
  ];
  for (const k of optionalArrayKeys) {
    if (parsed[k] !== undefined && parsed[k] !== null && !Array.isArray(parsed[k])) {
      return invalidProject(defaultErr);
    }
  }

  if (parsed.flowcharts !== undefined && parsed.flowcharts !== null && !isPlainObject(parsed.flowcharts)) {
    return invalidProject(defaultErr);
  }

  const fc = isPlainObject(parsed.flowcharts) ? parsed.flowcharts : null;
  const routing = parsed.routing !== undefined ? parsed.routing : fc?.routing;
  const vehicleRouting = parsed.vehicleRouting !== undefined ? parsed.vehicleRouting : fc?.vehicleRouting;
  const crowdRouting = parsed.crowdRouting !== undefined ? parsed.crowdRouting : fc?.crowdRouting;
  const lineRoutings = parsed.lineRoutings !== undefined ? parsed.lineRoutings : fc?.lineRoutings;

  if (!isValidGraphObject(routing) || !isValidGraphObject(vehicleRouting) || !isValidGraphObject(crowdRouting)) {
    return invalidProject(defaultErr);
  }
  if (lineRoutings !== undefined && lineRoutings !== null) {
    if (!isPlainObject(lineRoutings)) {
      return invalidProject(defaultErr);
    }
    for (const g of Object.values(lineRoutings)) {
      if (!isValidGraphObject(g)) {
        return invalidProject(defaultErr);
      }
    }
  }

  const rawMeta = isPlainObject(parsed.meta) ? parsed.meta : {};
  const meta = {
    ...rawMeta,
    name: String(rawMeta.name || 'Nhà Máy'),
    width: Number(rawMeta.width) > 0 ? Number(rawMeta.width) : 108000,
    depth: Number(rawMeta.depth) > 0 ? Number(rawMeta.depth) : 56000,
    gridStepX: Number(rawMeta.gridStepX) > 0 ? Number(rawMeta.gridStepX) : 6000,
    gridStepY: Number(rawMeta.gridStepY) > 0 ? Number(rawMeta.gridStepY) : 8000
  };

  const levels = Array.isArray(parsed.levels) && parsed.levels.length > 0
    ? parsed.levels.map((lv, idx) => ({
        ...lv,
        id: String(lv.id || `lv-${idx + 1}`),
        name: String(lv.name || `Tầng ${idx + 1}`),
        elevation: Number.isFinite(Number(lv.elevation)) ? Number(lv.elevation) : idx * 3600,
        height: Number(lv.height) > 0 ? Number(lv.height) : 3600,
        visible: lv.visible !== false
      }))
    : [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 3600, visible: true }];

  const finNum = (v, fb) => (Number.isFinite(Number(v)) ? Number(v) : fb);
  const validLvIds = new Set(levels.map(l => l.id));
  const defaultLvId = levels[0]?.id || 'lv-1';

  const zones = Array.isArray(parsed.zones)
    ? parsed.zones.map((z, idx) => ({
        ...z,
        id: String(z.id || `zone-${idx + 1}`),
        name: String(z.name ?? `Khu ${idx + 1}`)
      }))
    : [{ id: 'zone-a', name: 'Xưởng Chính A', x: 0, y: 0, w: meta.width, d: meta.depth, color: '#0ea5e9', visible: true }];

  const seenPartIds = new Set();
  const sanitizedParts = parsed.parts.map((p, idx) => {
    let pid = String(p.id || '').trim();
    if (!pid || seenPartIds.has(pid)) {
      pid = `part-imp-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`;
    }
    seenPartIds.add(pid);
    const lvId = p.levelId && validLvIds.has(p.levelId) ? p.levelId : defaultLvId;
    return {
      ...p,
      id: pid,
      levelId: lvId,
      x: finNum(p.x, 0),
      y: finNum(p.y, 0),
      z: Math.max(0, finNum(p.z, 0)),
      l: Math.max(50, finNum(p.l, 1000)),
      w: Math.max(50, finNum(p.w, 600)),
      h: Math.max(20, finNum(p.h, 800)),
      rotDeg: finNum(p.rotDeg, 0)
    };
  });

  const sanitizedMarkings = Array.isArray(parsed.floorMarkings)
    ? parsed.floorMarkings
        .filter(fm => isPlainObject(fm))
        .map(fm => ({
          ...fm,
          levelId: fm.levelId && validLvIds.has(fm.levelId) ? fm.levelId : defaultLvId,
          x: finNum(fm.x, 0),
          y: finNum(fm.y, 0),
          w: Math.max(200, finNum(fm.w, 2000)),
          d: Math.max(200, finNum(fm.d, 2000))
        }))
    : [];

  const sanitizedSlabs = Array.isArray(parsed.slabs)
    ? parsed.slabs
        .filter(s => isPlainObject(s))
        .map(s => ({
          ...s,
          levelId: s.levelId && validLvIds.has(s.levelId) ? s.levelId : defaultLvId,
          x: finNum(s.x, 0),
          y: finNum(s.y, 0),
          w: Math.max(500, finNum(s.w, 4000)),
          d: Math.max(500, finNum(s.d, 4000)),
          ...(s.z !== undefined ? { z: finNum(s.z, 0) } : {})
        }))
    : null;

  const normalized = {
    ...parsed,
    version: String(parsed.version || '1.0'),
    meta,
    levels,
    zones,
    lines: Array.isArray(parsed.lines) ? parsed.lines : [],
    parts: sanitizedParts,
    paths: Array.isArray(parsed.paths) ? parsed.paths : [],
    floorMarkings: sanitizedMarkings,
    floorTiles: Array.isArray(parsed.floorTiles) ? parsed.floorTiles : [],
    assemblies: Array.isArray(parsed.assemblies) ? parsed.assemblies : [],
    customCatalog: Array.isArray(parsed.customCatalog) ? parsed.customCatalog : [],
    bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : []
  };

  if (sanitizedSlabs) normalized.slabs = sanitizedSlabs;
  if (routing !== undefined) normalized.routing = routing;
  if (lineRoutings !== undefined) normalized.lineRoutings = lineRoutings;
  if (vehicleRouting !== undefined) normalized.vehicleRouting = vehicleRouting;
  if (crowdRouting !== undefined) normalized.crowdRouting = crowdRouting;

  return { ok: true, project: normalized, error: null };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugifyName(name) {
  return String(name || 'nha-may')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'factory_layout';
}

export function exportProjectJson(store) {
  const fac = store?.factory || {};
  const payload = {
    version: String(fac.version || '1.0'),
    ...fac,
    meta: {
      name: 'Nhà Máy',
      width: 108000,
      depth: 56000,
      gridStepX: 6000,
      gridStepY: 8000,
      ...(fac.meta || {})
    },
    levels: Array.isArray(fac.levels) && fac.levels.length
      ? fac.levels
      : [{ id: 'lv-1', name: 'Tầng 1', elevation: 0, height: 3600, visible: true }],
    zones: Array.isArray(fac.zones) ? fac.zones : [],
    lines: Array.isArray(fac.lines) ? fac.lines : [],
    parts: Array.isArray(fac.parts) ? fac.parts : [],
    paths: Array.isArray(fac.paths) ? fac.paths : [],
    floorMarkings: Array.isArray(fac.floorMarkings) ? fac.floorMarkings : [],
    floorTiles: Array.isArray(fac.floorTiles) ? fac.floorTiles : [],
    assemblies: Array.isArray(fac.assemblies) ? fac.assemblies : [],
    customCatalog: Array.isArray(fac.customCatalog) ? fac.customCatalog : [],
    bookmarks: Array.isArray(fac.bookmarks) ? fac.bookmarks : []
  };
  const json = (payload.parts?.length || 0) > 1000
    ? JSON.stringify(payload)
    : JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `${slugifyName(payload.meta.name)}.factory.json`);
  return payload;
}

export function exportAutoCadDxf(store, scope = 'visible') {
  const dxfContent = generateFactoryDXF(store, scope);
  const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8' });
  const suffix = scope === 'visible' && store.isolateTarget ? '_isolated' : '_full';
  downloadBlob(blob, `${slugifyName(store.factory.meta.name)}${suffix}.dxf`);
}

export async function exportModel3D(store, scene3d) {
  const { blob, ext } = await scene3d.export3DBlob();
  downloadBlob(blob, `${slugifyName(store.factory.meta.name)}_3d.${ext}`);
  return ext;
}

export function exportScreenshotPng(store, scene3d) {
  const dataUrl = scene3d.captureScreenshotDataUrl();
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${slugifyName(store.factory.meta.name)}_3d_view.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
