// ==========================================================================
// Kho Lưu Trữ Bền Vững IndexedDB ('factorycad_v1') & Bộ Đệm ObjectURL GLB
// Hỗ trợ chạy 100% Static Hosting (GitHub Pages / Offline) không cần server.py,
// kèm fallback tự động sang Map trong bộ nhớ khi IndexedDB không khả dụng.
// ==========================================================================

const DB_NAME = 'factorycad_v1';
const DB_VERSION = 1;
const STORE_GLBS = 'custom_glbs';
const STORE_PARTS = 'custom_parts';
const STORE_DRAFTS = 'project_drafts';
const IDB_GLB_PREFIX = 'idb://glb/';

const _memStores = {
  [STORE_GLBS]: new Map(),
  [STORE_PARTS]: new Map(),
  [STORE_DRAFTS]: new Map()
};

const _blobUrlCache = new Map(); // partId -> blob:... URL

let _dbPromise = null;
let _useMemoryFallback = false;

function _hasIndexedDb() {
  if (_useMemoryFallback) return false;
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null && typeof indexedDB.open === 'function';
  } catch (_) {
    return false;
  }
}

function _getDb() {
  if (!_hasIndexedDb()) return Promise.resolve(null);
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (ev) => {
        const db = ev.target?.result;
        if (!db) return;
        if (!db.objectStoreNames.contains(STORE_GLBS)) db.createObjectStore(STORE_GLBS);
        if (!db.objectStoreNames.contains(STORE_PARTS)) db.createObjectStore(STORE_PARTS);
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) db.createObjectStore(STORE_DRAFTS);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          _dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _useMemoryFallback = true;
        _dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        // Không treo vô hạn nếu có kết nối cũ đang giữ khóa phiên bản
        resolve(null);
      };
    } catch (_) {
      _useMemoryFallback = true;
      _dbPromise = null;
      resolve(null);
    }
  });

  return _dbPromise;
}

function _reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function _txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction error'));
  });
}

function _slugifyPartId(text) {
  const plain = String(text || 'part')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return plain.slice(0, 60) || 'part';
}

function _normalizePartId(partId) {
  const raw = String(partId || '').trim();
  if (!raw) return '';
  return raw.startsWith(IDB_GLB_PREFIX) ? raw.slice(IDB_GLB_PREFIX.length).trim() : raw;
}

function _decodeBase64ToBytes(rawStr) {
  let b64 = String(rawStr || '').trim();
  if (!b64) return null;
  const commaIdx = b64.indexOf(',');
  if (b64.startsWith('data:') && commaIdx !== -1) {
    b64 = b64.slice(commaIdx + 1);
  }
  b64 = b64.replace(/\s+/g, '');
  if (!b64) return null;

  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  return null;
}

function _encodeBytesToBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  return '';
}

async function _normalizeGlbPayload(glbBlobOrBase64) {
  if (!glbBlobOrBase64) return null;
  if (glbBlobOrBase64 instanceof Uint8Array) {
    return glbBlobOrBase64.byteLength > 0 ? glbBlobOrBase64 : null;
  }
  if (glbBlobOrBase64 instanceof ArrayBuffer) {
    return glbBlobOrBase64.byteLength > 0 ? new Uint8Array(glbBlobOrBase64) : null;
  }
  if (ArrayBuffer.isView(glbBlobOrBase64)) {
    return glbBlobOrBase64.byteLength > 0
      ? new Uint8Array(glbBlobOrBase64.buffer, glbBlobOrBase64.byteOffset, glbBlobOrBase64.byteLength)
      : null;
  }
  if (typeof Blob !== 'undefined' && glbBlobOrBase64 instanceof Blob) {
    if (glbBlobOrBase64.size === 0) return null;
    if (typeof glbBlobOrBase64.arrayBuffer === 'function') {
      return new Uint8Array(await glbBlobOrBase64.arrayBuffer());
    }
    return glbBlobOrBase64;
  }
  if (typeof glbBlobOrBase64 === 'string') {
    return _decodeBase64ToBytes(glbBlobOrBase64);
  }
  return null;
}

function _createObjectUrlForGlb(glbBytesOrBlob) {
  if (!glbBytesOrBlob) return null;
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
    const blob = glbBytesOrBlob instanceof Blob
      ? glbBytesOrBlob
      : new Blob([glbBytesOrBlob], { type: 'model/gltf-binary' });
    return URL.createObjectURL(blob);
  }
  if (glbBytesOrBlob instanceof Uint8Array) {
    const b64 = _encodeBytesToBase64(glbBytesOrBlob);
    return b64 ? `data:model/gltf-binary;base64,${b64}` : null;
  }
  return null;
}

function _cloneJsonSafe(val) {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(val);
    } catch (_) {
      // Dự phòng nếu đối tượng chứa thuộc tính không thể structuredClone
    }
  }
  return JSON.parse(JSON.stringify(val));
}

function _extractGlbBytesOrBlob(rec) {
  if (!rec) return null;
  if (rec instanceof Uint8Array || rec instanceof ArrayBuffer || (typeof Blob !== 'undefined' && rec instanceof Blob)) {
    return rec;
  }
  if (typeof rec === 'object') {
    return rec.bytes || rec.blob || null;
  }
  return null;
}

function _cacheBlobUrlForPart(partId, glbBytesOrBlob) {
  const pid = _normalizePartId(partId);
  if (!pid || !glbBytesOrBlob) return null;
  revokeGlbBlobUrlIdb(pid);
  const url = _createObjectUrlForGlb(glbBytesOrBlob);
  if (url) _blobUrlCache.set(pid, url);
  return url;
}

/**
 * Giải phóng ObjectURL GLB đang được đệm cho partId (tránh rò rỉ bộ nhớ Blob).
 */
export function revokeGlbBlobUrlIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return false;
  const existing = _blobUrlCache.get(pid);
  if (!existing) return false;
  if (existing.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(existing);
    } catch (_) {}
  }
  _blobUrlCache.delete(pid);
  return true;
}

/**
 * Lấy ObjectURL `blob:...` đã được nạp sẵn trong bộ nhớ cho partId (hoặc null).
 */
export function getGlbBlobUrlIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return null;
  return _blobUrlCache.get(pid) || null;
}

/**
 * Chuyển đổi URI `idb://glb/<partId>` sang ObjectURL đã đệm; giữ nguyên các URL khác.
 */
export function resolveGlbUrl(url) {
  if (typeof url !== 'string') return url;
  if (url.startsWith(IDB_GLB_PREFIX)) {
    return getGlbBlobUrlIdb(url.slice(IDB_GLB_PREFIX.length));
  }
  return url;
}

/**
 * Nạp bất đồng bộ ObjectURL GLB từ IndexedDB (hoặc Map dự phòng) nếu chưa có trong bộ đệm.
 */
export async function ensureGlbBlobUrlIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return null;
  const cached = _blobUrlCache.get(pid);
  if (cached) return cached;

  const db = await _getDb();
  let glbRec = null;
  if (db) {
    try {
      const tx = db.transaction([STORE_GLBS], 'readonly');
      glbRec = await _reqToPromise(tx.objectStore(STORE_GLBS).get(pid));
    } catch (_) {
      glbRec = _memStores[STORE_GLBS].get(pid) || null;
    }
  } else {
    glbRec = _memStores[STORE_GLBS].get(pid) || null;
  }

  const glbBytesOrBlob = _extractGlbBytesOrBlob(glbRec);
  if (!glbBytesOrBlob) return null;
  return _cacheBlobUrlForPart(pid, glbBytesOrBlob);
}

/**
 * Lưu thiết bị tùy chỉnh (.glb + metadata + thumbnail) vào IndexedDB ('factorycad_v1').
 */
export async function saveCustomPartIdb(partDef, glbBlobOrBase64 = null, thumbDataUrl = null) {
  const rawDef = partDef && typeof partDef === 'object' ? partDef : {};
  const explicitId = _normalizePartId(rawDef.id);
  let partId = explicitId || _slugifyPartId(rawDef.name || 'custom-part');

  const db = await _getDb();
  if (!explicitId) {
    let existingKeys = null;
    if (db) {
      try {
        const tx = db.transaction([STORE_PARTS], 'readonly');
        const keys = await _reqToPromise(tx.objectStore(STORE_PARTS).getAllKeys());
        existingKeys = new Set(keys.map(k => String(k)));
      } catch (_) {
        existingKeys = new Set(_memStores[STORE_PARTS].keys());
      }
    } else {
      existingKeys = new Set(_memStores[STORE_PARTS].keys());
    }
    if (existingKeys.has(partId)) {
      const base = partId;
      let idx = 2;
      while (existingKeys.has(`${base}-${idx}`)) idx++;
      partId = `${base}-${idx}`;
    }
  }

  const glbBytesOrBlob = await _normalizeGlbPayload(glbBlobOrBase64);
  const glbUrl = `${IDB_GLB_PREFIX}${partId}`;
  const cleanThumb = thumbDataUrl || rawDef.thumbUrl || rawDef.thumb || null;

  const part = {
    ..._cloneJsonSafe(rawDef),
    id: partId,
    glbUrl,
    ...(glbBytesOrBlob && !rawDef.model ? { model: glbUrl } : {}),
    ...(cleanThumb ? { thumbUrl: cleanThumb } : {})
  };
  const now = Date.now();
  part.updatedAt = now;
  if (!part.createdAt) part.createdAt = new Date(now).toISOString();

  const partRecord = {
    id: partId,
    part,
    thumbDataUrl: cleanThumb,
    updatedAt: now
  };
  const glbRecord = glbBytesOrBlob
    ? { id: partId, bytes: glbBytesOrBlob, mimeType: 'model/gltf-binary', updatedAt: now }
    : null;

  let persisted = false;
  if (db) {
    try {
      const tx = db.transaction([STORE_PARTS, STORE_GLBS], 'readwrite');
      tx.objectStore(STORE_PARTS).put(partRecord, partId);
      if (glbRecord) {
        tx.objectStore(STORE_GLBS).put(glbRecord, partId);
      } else {
        tx.objectStore(STORE_GLBS).delete(partId);
      }
      await _txDone(tx);
      persisted = true;
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        return { ok: false, part, glbUrl, error: err.message || 'IndexedDB quota exceeded' };
      }
      _useMemoryFallback = true;
    }
  }

  if (!persisted) {
    _memStores[STORE_PARTS].set(partId, partRecord);
    if (glbRecord) _memStores[STORE_GLBS].set(partId, glbRecord);
    else _memStores[STORE_GLBS].delete(partId);
  }

  if (glbBytesOrBlob) {
    _cacheBlobUrlForPart(partId, glbBytesOrBlob);
  } else {
    revokeGlbBlobUrlIdb(partId);
  }

  return { ok: true, part, glbUrl };
}

/**
 * Tải toàn bộ thiết bị tùy chỉnh từ IndexedDB và làm ấm bộ đệm ObjectURL GLB.
 */
export async function loadAllCustomPartsIdb() {
  const db = await _getDb();
  let partRecords = [];
  let glbRecordsMap = new Map();

  if (db) {
    try {
      const tx = db.transaction([STORE_PARTS, STORE_GLBS], 'readonly');
      const partsStore = tx.objectStore(STORE_PARTS);
      const glbsStore = tx.objectStore(STORE_GLBS);
      const [allParts, allGlbKeys, allGlbVals] = await Promise.all([
        _reqToPromise(partsStore.getAll()),
        _reqToPromise(glbsStore.getAllKeys()),
        _reqToPromise(glbsStore.getAll())
      ]);
      partRecords = Array.isArray(allParts) ? allParts : [];
      if (Array.isArray(allGlbKeys) && Array.isArray(allGlbVals)) {
        for (let i = 0; i < allGlbKeys.length; i++) {
          glbRecordsMap.set(String(allGlbKeys[i]), allGlbVals[i]);
        }
      }
    } catch (_) {
      partRecords = Array.from(_memStores[STORE_PARTS].values());
      glbRecordsMap = new Map(_memStores[STORE_GLBS].entries());
    }
  } else {
    partRecords = Array.from(_memStores[STORE_PARTS].values());
    glbRecordsMap = new Map(_memStores[STORE_GLBS].entries());
  }

  const out = [];
  for (const rec of partRecords) {
    if (!rec || typeof rec !== 'object') continue;
    const part = rec.part ? { ...rec.part } : { ...rec };
    const partId = _normalizePartId(part.id || rec.id);
    if (!partId) continue;
    part.id = partId;
    if (!part.glbUrl) part.glbUrl = `${IDB_GLB_PREFIX}${partId}`;

    const glbRec = glbRecordsMap.get(partId);
    const glbBytesOrBlob = _extractGlbBytesOrBlob(glbRec);
    if (glbBytesOrBlob && !_blobUrlCache.has(partId)) {
      _cacheBlobUrlForPart(partId, glbBytesOrBlob);
    }
    const thumbDataUrl = rec.thumbDataUrl ?? part.thumbUrl ?? part.thumb ?? null;
    out.push({ part, glbBytesOrBlob, thumbDataUrl });
  }
  return out;
}

/**
 * Xóa thiết bị tùy chỉnh khỏi cả custom_parts và custom_glbs, đồng thời thu hồi ObjectURL.
 */
export async function deleteCustomPartIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return { ok: false, id: '' };

  revokeGlbBlobUrlIdb(pid);
  _memStores[STORE_PARTS].delete(pid);
  _memStores[STORE_GLBS].delete(pid);

  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_PARTS, STORE_GLBS], 'readwrite');
      tx.objectStore(STORE_PARTS).delete(pid);
      tx.objectStore(STORE_GLBS).delete(pid);
      await _txDone(tx);
    } catch (_) {
      // Đã dọn bộ nhớ dự phòng phía trên
    }
  }

  return { ok: true, id: pid };
}

/**
 * Lưu bản nháp dự án vào store `project_drafts`.
 */
export async function saveProjectDraftIdb(key = 'autosave', projectObj = null) {
  const draftKey = String(key || 'autosave');
  const safeProject = _cloneJsonSafe(projectObj);
  const record = { key: draftKey, project: safeProject, updatedAt: Date.now() };

  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(record, draftKey);
      await _txDone(tx);
      return { ok: true, key: draftKey };
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        return { ok: false, key: draftKey, error: err.message || 'IndexedDB quota exceeded' };
      }
      _useMemoryFallback = true;
    }
  }

  _memStores[STORE_DRAFTS].set(draftKey, record);
  return { ok: true, key: draftKey };
}

/**
 * Đọc bản nháp dự án từ store `project_drafts` (trả về null nếu chưa có).
 */
export async function loadProjectDraftIdb(key = 'autosave') {
  const draftKey = String(key || 'autosave');
  const db = await _getDb();
  let rec = null;

  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readonly');
      rec = await _reqToPromise(tx.objectStore(STORE_DRAFTS).get(draftKey));
    } catch (_) {
      rec = _memStores[STORE_DRAFTS].get(draftKey) || null;
    }
  } else {
    rec = _memStores[STORE_DRAFTS].get(draftKey) || null;
  }

  if (!rec) return null;
  const project = typeof rec === 'object' && 'project' in rec ? rec.project : rec;
  return _cloneJsonSafe(project);
}

/**
 * Xóa bản nháp dự án khỏi store `project_drafts`.
 */
export async function clearProjectDraftIdb(key = 'autosave') {
  const draftKey = String(key || 'autosave');
  _memStores[STORE_DRAFTS].delete(draftKey);

  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_DRAFTS).delete(draftKey);
      await _txDone(tx);
    } catch (_) {
      // Đã dọn bộ nhớ dự phòng phía trên
    }
  }

  return { ok: true, key: draftKey };
}
