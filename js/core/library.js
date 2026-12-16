// ==========================================================================
// Thư viện Part (đọc từ thư mục parts/ qua server.py)
// ==========================================================================

import { DOMAINS } from './catalog.js';

export async function loadLibrary(store) {
  const isLocalCompanion = typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const urls = isLocalCompanion
    ? ['/api/parts', './parts/manifest.json']
    : ['./parts/manifest.json', '/api/parts'];
  for (const url of urls) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      const ct = resp.headers.get('content-type') || '';
      if (!resp.ok) continue;
      if (!url.endsWith('.json') && !ct.includes('application/json')) continue;
      const data = await resp.json();
      const normParts = (data.parts || []).map(p => {
        const rawBase = String(p.base || `./parts/${p.domain || 'factory'}/${p.id}/`);
        const cleanBase = (rawBase.startsWith('/') && !rawBase.startsWith('//')) ? `.${rawBase}` : rawBase;
        return { ...p, base: cleanBase };
      });
      store.setLibrary(normParts);
      return true;
    } catch (_) {
      // Thử nguồn tĩnh kế tiếp khi không chạy server.py
    }
  }
  store.setLibrary([]);
  return false;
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
    thumbUrl: def.thumb ? `${def.base}${def.thumb}` : null,
    tags: def.tags || [],
    workers: def.workers ?? 0,
    cycle: 0,
    power: def.power ?? 0
  };
}

export async function deleteLibraryPart(store, partId) {
  const resp = await fetch(`/api/parts/${encodeURIComponent(partId)}`, { method: 'DELETE' });
  await loadLibrary(store);
  return resp.ok;
}
