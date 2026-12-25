// ==========================================================================
// Thư viện Part (đọc từ thư mục parts/ qua server.py hoặc manifest tĩnh + IndexedDB)
// ==========================================================================

import { DOMAINS } from './catalog.js';
import { loadAllCustomPartsIdb, deleteCustomPartIdb } from '../io/idbAssetStore.js';

const DIRECT_URL_RE = /^(?:idb:\/\/|blob:|data:|https?:\/\/)/i;

function isDirectUri(val) {
  return typeof val === 'string' && DIRECT_URL_RE.test(val.trim());
}

function normalizeLibraryDef(rawDef) {
  if (!rawDef || typeof rawDef !== 'object' || !rawDef.id) return null;
  const rawGlbUrl = typeof rawDef.glbUrl === 'string' ? rawDef.glbUrl.trim() : '';
  const rawModel = typeof rawDef.model === 'string' ? rawDef.model.trim() : '';
  const isDirectModel = isDirectUri(rawModel) || isDirectUri(rawGlbUrl);

  let cleanBase = '';
  if (!isDirectModel) {
    const rawBase = String(rawDef.base || `./parts/${rawDef.domain || 'factory'}/${rawDef.id}/`);
    cleanBase = (rawBase.startsWith('/') && !rawBase.startsWith('//')) ? `.${rawBase}` : rawBase;
  }

  const normalizedModel = rawModel || (rawGlbUrl || undefined);
  const rawThumb = rawDef.thumb || rawDef.thumbUrl || rawDef.thumbDataUrl || null;

  return {
    ...rawDef,
    base: cleanBase,
    ...(normalizedModel ? { model: normalizedModel } : {}),
    ...(rawGlbUrl ? { glbUrl: rawGlbUrl } : {}),
    ...(rawThumb ? { thumb: rawThumb } : {})
  };
}

export async function loadLibrary(store) {
  const isLocalCompanion = typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const urls = isLocalCompanion
    ? ['/api/parts', './parts/manifest.json']
    : ['./parts/manifest.json', '/api/parts'];

  const byId = new Map();
  let remoteOk = false;

  for (const url of urls) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      const ct = resp.headers?.get?.('content-type') || '';
      if (!url.endsWith('.json') && !ct.includes('application/json')) continue;
      const data = await resp.json();
      if (!data || !Array.isArray(data.parts)) continue;
      for (const raw of data.parts) {
        const norm = normalizeLibraryDef(raw);
        if (norm && !byId.has(norm.id)) {
          byId.set(norm.id, norm);
        }
      }
      remoteOk = true;
      break;
    } catch (_) {
      // Thử nguồn tĩnh kế tiếp khi không chạy server.py
    }
  }

  let idbOk = false;
  try {
    const idbRecords = await loadAllCustomPartsIdb({ metadataOnly: true });
    if (Array.isArray(idbRecords)) {
      idbOk = true;
      for (const rec of idbRecords) {
        const p = rec?.part;
        if (!p || !p.id) continue;
        const glbUri = isDirectUri(p.glbUrl)
          ? p.glbUrl.trim()
          : (isDirectUri(p.model) ? p.model.trim() : `idb://glb/${p.id}`);
        const norm = normalizeLibraryDef({
          ...p,
          base: '',
          model: isDirectUri(p.model) ? p.model.trim() : glbUri,
          glbUrl: glbUri,
          thumb: rec.thumbDataUrl || p.thumbUrl || p.thumb || null,
          storage: 'idb'
        });
        if (norm && !byId.has(norm.id)) {
          byId.set(norm.id, norm);
        }
      }
    }
  } catch (_) {
    // Bỏ qua nếu IndexedDB không khả dụng
  }

  store.setLibrary(Array.from(byId.values()));
  return remoteOk || idbOk;
}

function codePrefixFromName(name) {
  const plain = String(name || 'PART')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D');
  const words = plain.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return (words.map(w => w[0]).join('').slice(0, 4) || 'P').toUpperCase();
}

export function defToTemplate(def) {
  const dom = DOMAINS.find(d => d.id === def.domain) || DOMAINS[0];
  const size = def.size || { l: 1000, w: 1000, h: 1000 };
  const rawModel = typeof def.model === 'string' ? def.model.trim() : '';
  const rawGlbUrl = typeof def.glbUrl === 'string' ? def.glbUrl.trim() : '';
  const isDirectModel = isDirectUri(rawModel) || isDirectUri(rawGlbUrl);
  const cleanBase = isDirectModel ? '' : String(def.base || '');
  const rawThumb = def.thumb || def.thumbUrl || def.thumbDataUrl || '';
  const thumbStr = typeof rawThumb === 'string' ? rawThumb.trim() : '';
  const thumbUrl = thumbStr
    ? ((isDirectUri(thumbStr) || thumbStr.startsWith('/'))
        ? thumbStr
        : `${cleanBase}${thumbStr}`)
    : null;

  return {
    tplId: `lib:${def.id}`,
    libId: def.id,
    moduleId: def.moduleId || null,
    accessories: def.accessories ? JSON.parse(JSON.stringify(def.accessories)) : undefined,
    domain: dom.id,
    category: 'library',
    libCategory: def.category || '',
    shape: def.moduleId ? 'parametric_module' : 'model',
    name: def.name,
    codePrefix: codePrefixFromName(def.name),
    layer: def.layer || dom.layer,
    color: def.color || '#94a3b8',
    l: size.l, w: size.w, h: size.h,
    hasInOutPorts: Boolean(def.hasPorts || def.moduleId || (def.ports && def.ports.length)),
    mount: def.mount || 'floor',
    elevation: def.mount === 'floor' ? 0 : (def.elevation || 0),
    base: cleanBase,
    ...(rawModel ? { model: rawModel } : {}),
    ...(rawGlbUrl ? { glbUrl: rawGlbUrl } : {}),
    thumbUrl,
    tags: def.tags || [],
    workers: def.workers ?? 0,
    cycle: 0,
    power: def.power ?? 0
  };
}

export async function deleteLibraryPart(store, partId) {
  let idbOk = false;
  try {
    const res = await deleteCustomPartIdb(partId);
    idbOk = res === undefined ? true : (typeof res === 'boolean' ? res : res?.ok !== false);
  } catch (_) {
    idbOk = false;
  }

  let serverOk = false;
  try {
    const resp = await fetch(`/api/parts/${encodeURIComponent(partId)}`, { method: 'DELETE' });
    serverOk = Boolean(resp && resp.ok);
  } catch (_) {
    // Môi trường static hosting không có /api/parts
    serverOk = false;
  }

  await loadLibrary(store);
  return idbOk || serverOk;
}
