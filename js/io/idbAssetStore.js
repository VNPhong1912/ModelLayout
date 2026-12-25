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
const IDB_UNDERLAY_PREFIX = '__underlay__:';

const _memStores = {
  [STORE_GLBS]: new Map(),
  [STORE_PARTS]: new Map(),
  [STORE_DRAFTS]: new Map()
};

const _blobUrlCache = new Map(); // partId -> blob:... URL

// Lớp phủ bộ nhớ tạm cho phiên xem dự án chia sẻ (Ephemeral Shared Overlay — tuyệt đối không ghi đè IndexedDB máy khách)
const _ephemeralParts = new Map();    // partId -> { id, part, thumbDataUrl, updatedAt }
const _ephemeralGlbs = new Map();     // partId -> Uint8Array
const _ephemeralBlobUrls = new Map(); // partId -> blob:... | data:model/gltf-binary;base64,...

let _dbPromise = null;
let _useMemoryFallback = false;
let _dbOpenBlocked = false;

function _hasIndexedDb() {
  if (_useMemoryFallback) return false;
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null && typeof indexedDB.open === 'function';
  } catch (_) {
    return false;
  }
}

/**
 * Kiểm tra kho IndexedDB có thực sự ghi bền vững qua phiên tải lại trang hay không
 * (trả về false trên Node/headless, chế độ ẩn danh khóa IDB, hoặc khi đang dùng Map dự phòng trong RAM).
 */
export function isIdbDurable() {
  return Boolean(!_useMemoryFallback && !_dbOpenBlocked && _hasIndexedDb());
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
        _dbOpenBlocked = false;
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
        _dbOpenBlocked = true;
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
  let raw = String(partId || '').trim();
  if (!raw) return '';
  if (raw.startsWith(`./${IDB_GLB_PREFIX}`)) raw = raw.slice(2);
  return raw.startsWith(IDB_GLB_PREFIX) ? raw.slice(IDB_GLB_PREFIX.length).trim() : raw;
}

function _isIdbGlbUri(val) {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return s.startsWith(IDB_GLB_PREFIX) || s.startsWith(`./${IDB_GLB_PREFIX}`);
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

function _normalizeGlbBytesSync(rawPayload) {
  if (!rawPayload) return null;
  if (rawPayload instanceof Uint8Array) {
    return rawPayload.byteLength > 0
      ? new Uint8Array(rawPayload.buffer, rawPayload.byteOffset, rawPayload.byteLength)
      : null;
  }
  if (rawPayload instanceof ArrayBuffer) {
    return rawPayload.byteLength > 0 ? new Uint8Array(rawPayload) : null;
  }
  if (ArrayBuffer.isView(rawPayload)) {
    return rawPayload.byteLength > 0
      ? new Uint8Array(rawPayload.buffer, rawPayload.byteOffset, rawPayload.byteLength)
      : null;
  }
  if (Array.isArray(rawPayload)) {
    return rawPayload.length > 0 ? Uint8Array.from(rawPayload) : null;
  }
  if (typeof rawPayload === 'string') {
    return _decodeBase64ToBytes(rawPayload);
  }
  return null;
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
 * Lấy ObjectURL `blob:...` đã được nạp sẵn trong bộ nhớ cho partId (ưu tiên lớp phủ phiên chia sẻ tạm trước).
 */
export function getGlbBlobUrlIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return null;
  if (_ephemeralBlobUrls.has(pid)) {
    return _ephemeralBlobUrls.get(pid) || null;
  }
  if (_ephemeralGlbs.has(pid)) {
    const ephUrl = _createObjectUrlForGlb(_ephemeralGlbs.get(pid));
    if (ephUrl) {
      _ephemeralBlobUrls.set(pid, ephUrl);
      return ephUrl;
    }
  }
  return _blobUrlCache.get(pid) || null;
}

/**
 * Chuyển đổi URI `idb://glb/<partId>` sang ObjectURL đã đệm; giữ nguyên các URL khác.
 */
export function resolveGlbUrl(url) {
  if (typeof url !== 'string') return url;
  if (_isIdbGlbUri(url)) {
    return getGlbBlobUrlIdb(_normalizePartId(url));
  }
  return url;
}

/**
 * Nạp bất đồng bộ ObjectURL GLB (ưu tiên lớp phủ chia sẻ tạm trước khi đọc từ IndexedDB / Map dự phòng).
 */
export async function ensureGlbBlobUrlIdb(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return null;
  if (_ephemeralBlobUrls.has(pid)) {
    return _ephemeralBlobUrls.get(pid) || null;
  }
  if (_ephemeralGlbs.has(pid)) {
    const ephUrl = _createObjectUrlForGlb(_ephemeralGlbs.get(pid));
    if (ephUrl) _ephemeralBlobUrls.set(pid, ephUrl);
    return ephUrl;
  }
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
  // Concurrent thumbnail and scene requests must share the same live URL.
  const ready = getGlbBlobUrlIdb(pid);
  if (ready || !glbBytesOrBlob) return ready;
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
export async function loadAllCustomPartsIdb({ metadataOnly = false } = {}) {
  const db = await _getDb();
  let partRecords = [];
  let glbRecordsMap = new Map();

  if (db) {
    try {
      const tx = db.transaction(metadataOnly ? [STORE_PARTS] : [STORE_PARTS, STORE_GLBS], 'readonly');
      const partsStore = tx.objectStore(STORE_PARTS);
      const glbsStore = metadataOnly ? null : tx.objectStore(STORE_GLBS);
      const [allParts, allGlbKeys, allGlbVals] = await Promise.all([
        _reqToPromise(partsStore.getAll()),
        metadataOnly ? [] : _reqToPromise(glbsStore.getAllKeys()),
        metadataOnly ? [] : _reqToPromise(glbsStore.getAll())
      ]);
      partRecords = Array.isArray(allParts) ? allParts : [];
      if (Array.isArray(allGlbKeys) && Array.isArray(allGlbVals)) {
        for (let i = 0; i < allGlbKeys.length; i++) {
          glbRecordsMap.set(String(allGlbKeys[i]), allGlbVals[i]);
        }
      }
    } catch (_) {
      partRecords = Array.from(_memStores[STORE_PARTS].values());
      if (!metadataOnly) glbRecordsMap = new Map(_memStores[STORE_GLBS].entries());
    }
  } else {
    partRecords = Array.from(_memStores[STORE_PARTS].values());
    if (!metadataOnly) glbRecordsMap = new Map(_memStores[STORE_GLBS].entries());
  }

  const byId = new Map();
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
    byId.set(partId, { part, glbBytesOrBlob, thumbDataUrl });
  }

  // Phủ lên bằng tài sản chia sẻ tạm trong RAM (không can thiệp bản lưu bền vững của máy khách)
  for (const [pid, ephRec] of _ephemeralParts.entries()) {
    const part = { ..._cloneJsonSafe(ephRec.part), id: pid };
    if (!part.glbUrl) part.glbUrl = `${IDB_GLB_PREFIX}${pid}`;
    const ephBytes = metadataOnly ? null : _ephemeralGlbs.get(pid) || null;
    if (ephBytes && !_ephemeralBlobUrls.has(pid)) {
      const ephUrl = _createObjectUrlForGlb(ephBytes);
      if (ephUrl) _ephemeralBlobUrls.set(pid, ephUrl);
    }
    const glbBytesOrBlob = ephBytes ?? byId.get(pid)?.glbBytesOrBlob ?? null;
    const thumbDataUrl = ephRec.thumbDataUrl ?? part.thumbDataUrl ?? part.thumbUrl ?? part.thumb ?? null;
    byId.set(pid, { part, glbBytesOrBlob, thumbDataUrl });
  }

  return Array.from(byId.values());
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
  const updatedAt = Date.now();
  const rawProject = projectObj === undefined ? null : projectObj;

  const db = await _getDb();
  if (db) {
    try {
      // Ghi trực tiếp projectObj vào IndexedDB (tận dụng 1 lần structured clone gốc của IDB)
      const tx = db.transaction([STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_DRAFTS).put({ key: draftKey, project: rawProject, updatedAt }, draftKey);
      await _txDone(tx);
      return { ok: true, durable: true, key: draftKey };
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        return { ok: false, durable: false, key: draftKey, error: err.message || 'IndexedDB quota exceeded' };
      }
      if (err?.name === 'DataCloneError') {
        try {
          const cleanProject = _cloneJsonSafe(rawProject);
          const retryTx = db.transaction([STORE_DRAFTS], 'readwrite');
          retryTx.objectStore(STORE_DRAFTS).put({ key: draftKey, project: cleanProject, updatedAt }, draftKey);
          await _txDone(retryTx);
          return { ok: true, durable: true, key: draftKey };
        } catch (retryErr) {
          if (retryErr?.name === 'QuotaExceededError') {
            return { ok: false, durable: false, key: draftKey, error: retryErr.message || 'IndexedDB quota exceeded' };
          }
        }
      }
      _useMemoryFallback = true;
    }
  }

  const safeProject = _cloneJsonSafe(rawProject);
  _memStores[STORE_DRAFTS].set(draftKey, { key: draftKey, project: safeProject, updatedAt });
  return { ok: true, durable: false, key: draftKey };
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

function _normalizeUnderlayLevelId(levelId) {
  const clean = String(levelId || 'lv-1').trim();
  return clean || 'lv-1';
}

function _underlayKeyRange() {
  if (typeof IDBKeyRange !== 'undefined' && typeof IDBKeyRange.bound === 'function') {
    return IDBKeyRange.bound(IDB_UNDERLAY_PREFIX, `${IDB_UNDERLAY_PREFIX}\uffff`, false, false);
  }
  return null;
}

/**
 * Lưu bản vẽ nền 2D (Blueprint Underlay) theo tầng vào store `project_drafts`
 * với tiền tố khóa `__underlay__:` (không xung đột bản nháp dự án, giữ nguyên DB_VERSION = 1).
 */
export async function saveUnderlayIdb(levelId, record) {
  const lvId = _normalizeUnderlayLevelId(levelId);
  const storageKey = `${IDB_UNDERLAY_PREFIX}${lvId}`;
  const updatedAt = Date.now();
  const baseRec = record && typeof record === 'object' ? record : {};
  const payload = { ...baseRec, levelId: lvId, updatedAt };

  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(payload, storageKey);
      await _txDone(tx);
      return { ok: true, durable: true, key: storageKey, levelId: lvId };
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        return { ok: false, durable: false, key: storageKey, levelId: lvId, error: err.message || 'IndexedDB quota exceeded' };
      }
      if (err?.name === 'DataCloneError') {
        try {
          const cleanPayload = _cloneJsonSafe(payload);
          const retryTx = db.transaction([STORE_DRAFTS], 'readwrite');
          retryTx.objectStore(STORE_DRAFTS).put(cleanPayload, storageKey);
          await _txDone(retryTx);
          return { ok: true, durable: true, key: storageKey, levelId: lvId };
        } catch (retryErr) {
          if (retryErr?.name === 'QuotaExceededError') {
            return { ok: false, durable: false, key: storageKey, levelId: lvId, error: retryErr.message || 'IndexedDB quota exceeded' };
          }
        }
      }
      _useMemoryFallback = true;
    }
  }

  const safePayload = _cloneJsonSafe(payload);
  _memStores[STORE_DRAFTS].set(storageKey, safePayload);
  return { ok: true, durable: false, key: storageKey, levelId: lvId };
}

/**
 * Đọc toàn bộ bản vẽ nền 2D đang lưu (các khóa bắt đầu bằng `__underlay__:`).
 */
export async function loadAllUnderlaysIdb() {
  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readonly');
      const draftsStore = tx.objectStore(STORE_DRAFTS);
      const range = _underlayKeyRange();
      const [keys, vals] = await Promise.all([
        _reqToPromise(range ? draftsStore.getAllKeys(range) : draftsStore.getAllKeys()),
        _reqToPromise(range ? draftsStore.getAll(range) : draftsStore.getAll())
      ]);
      const out = [];
      if (Array.isArray(keys) && Array.isArray(vals)) {
        for (let i = 0; i < keys.length; i++) {
          const k = String(keys[i] ?? '');
          if (!k.startsWith(IDB_UNDERLAY_PREFIX)) continue;
          const val = vals[i];
          if (!val || typeof val !== 'object') continue;
          const cloned = _cloneJsonSafe(val);
          if (!cloned.levelId) cloned.levelId = k.slice(IDB_UNDERLAY_PREFIX.length) || 'lv-1';
          out.push(cloned);
        }
      }
      return out;
    } catch (_) {
      // Dự phòng đọc từ Map trong RAM
    }
  }

  const out = [];
  for (const [k, val] of _memStores[STORE_DRAFTS].entries()) {
    if (typeof k !== 'string' || !k.startsWith(IDB_UNDERLAY_PREFIX)) continue;
    if (!val || typeof val !== 'object') continue;
    const cloned = _cloneJsonSafe(val);
    if (!cloned.levelId) cloned.levelId = k.slice(IDB_UNDERLAY_PREFIX.length) || 'lv-1';
    out.push(cloned);
  }
  return out;
}

/**
 * Xóa bản vẽ nền 2D của một tầng cụ thể khỏi store `project_drafts`.
 */
export async function deleteUnderlayIdb(levelId) {
  const lvId = _normalizeUnderlayLevelId(levelId);
  const storageKey = `${IDB_UNDERLAY_PREFIX}${lvId}`;
  _memStores[STORE_DRAFTS].delete(storageKey);

  const db = await _getDb();
  if (db) {
    try {
      const tx = db.transaction([STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_DRAFTS).delete(storageKey);
      await _txDone(tx);
    } catch (_) {
      // Đã dọn bộ nhớ dự phòng phía trên
    }
  }

  return { ok: true, key: storageKey, levelId: lvId };
}

/**
 * Xóa toàn bộ các khóa bản vẽ nền 2D (`__underlay__:*`) mà không chạm tới bản nháp dự án.
 */
export async function clearAllUnderlaysIdb() {
  let memDeleted = 0;
  for (const k of Array.from(_memStores[STORE_DRAFTS].keys())) {
    if (typeof k === 'string' && k.startsWith(IDB_UNDERLAY_PREFIX)) {
      _memStores[STORE_DRAFTS].delete(k);
      memDeleted++;
    }
  }

  let dbDeleted = 0;
  const db = await _getDb();
  if (db) {
    try {
      const readTx = db.transaction([STORE_DRAFTS], 'readonly');
      const readStore = readTx.objectStore(STORE_DRAFTS);
      const range = _underlayKeyRange();
      const allKeys = await _reqToPromise(range ? readStore.getAllKeys(range) : readStore.getAllKeys());
      const matchingKeys = Array.isArray(allKeys)
        ? allKeys.filter((k) => typeof k === 'string' && k.startsWith(IDB_UNDERLAY_PREFIX))
        : [];
      if (matchingKeys.length > 0) {
        const writeTx = db.transaction([STORE_DRAFTS], 'readwrite');
        const writeStore = writeTx.objectStore(STORE_DRAFTS);
        for (const k of matchingKeys) {
          writeStore.delete(k);
          dbDeleted++;
        }
        await _txDone(writeTx);
      }
    } catch (_) {
      // Đã dọn bộ nhớ dự phòng phía trên
    }
  }

  return { ok: true, deletedCount: Math.max(memDeleted, dbDeleted) };
}

/**
 * Lấy danh sách toàn bộ partId hiện đang nằm trong lớp phủ chia sẻ tạm (để thu hồi prototype 3D tương ứng).
 */
export function getEphemeralSharedPartIds() {
  return Array.from(new Set([
    ..._ephemeralParts.keys(),
    ..._ephemeralGlbs.keys(),
    ..._ephemeralBlobUrls.keys()
  ]));
}

/**
 * Xóa toàn bộ lớp phủ tài sản chia sẻ tạm trong bộ nhớ và thu hồi các ObjectURL tạm.
 */
export function clearEphemeralSharedAssets() {
  const clearedCount = _ephemeralParts.size || _ephemeralGlbs.size || _ephemeralBlobUrls.size;
  for (const url of _ephemeralBlobUrls.values()) {
    if (typeof url === 'string' && url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
  }
  _ephemeralBlobUrls.clear();
  _ephemeralParts.clear();
  _ephemeralGlbs.clear();
  return clearedCount;
}

/**
 * Đăng ký tài sản tùy chỉnh & nhị phân GLB từ gói dự án chia sẻ vào lớp phủ RAM (không ghi vào IndexedDB).
 */
export function registerEphemeralSharedAssets(customParts = [], glbs = []) {
  clearEphemeralSharedAssets();

  if (Array.isArray(glbs)) {
    for (const item of glbs) {
      if (!item || typeof item !== 'object') continue;
      const pid = _normalizePartId(item.id || item.partId);
      if (!pid) continue;
      const bytes = _normalizeGlbBytesSync(item.bytes ?? item.data ?? item.glb ?? item.base64);
      if (!bytes || bytes.byteLength === 0) continue;
      _ephemeralGlbs.set(pid, bytes);
      const url = _createObjectUrlForGlb(bytes);
      if (url) _ephemeralBlobUrls.set(pid, url);
    }
  }

  if (Array.isArray(customParts)) {
    const now = Date.now();
    for (const entry of customParts) {
      if (!entry || typeof entry !== 'object') continue;
      const rawPart = entry.part && typeof entry.part === 'object' ? entry.part : entry;
      let rawId = rawPart.id || entry.id || rawPart.libId || '';
      if (!rawId && typeof rawPart.tplId === 'string' && rawPart.tplId.startsWith('lib:')) {
        rawId = rawPart.tplId.slice(4);
      }
      if (!rawId && _isIdbGlbUri(rawPart.glbUrl)) rawId = rawPart.glbUrl;
      if (!rawId && _isIdbGlbUri(rawPart.model)) rawId = rawPart.model;
      const pid = _normalizePartId(rawId);
      if (!pid) continue;

      const hasGlb = _ephemeralGlbs.has(pid);
      const cleanThumb = entry.thumbDataUrl ?? rawPart.thumbDataUrl ?? rawPart.thumbUrl ?? rawPart.thumb ?? null;
      const part = {
        ..._cloneJsonSafe(rawPart),
        id: pid
      };
      if (hasGlb) {
        part.glbUrl = `${IDB_GLB_PREFIX}${pid}`;
        if (!part.model || _isIdbGlbUri(part.model)) {
          part.model = part.glbUrl;
        }
      } else if (!part.glbUrl && _isIdbGlbUri(part.model)) {
        part.glbUrl = `${IDB_GLB_PREFIX}${pid}`;
      }
      if (cleanThumb && !part.thumbUrl) {
        part.thumbUrl = cleanThumb;
      }

      _ephemeralParts.set(pid, {
        id: pid,
        part,
        thumbDataUrl: cleanThumb,
        updatedAt: now
      });
    }
  }

  return {
    countParts: _ephemeralParts.size,
    countGlbs: _ephemeralGlbs.size
  };
}

/**
 * Lưu vĩnh viễn toàn bộ tài sản trong lớp phủ chia sẻ tạm vào IndexedDB khi nhân bản dự án (allow_clone).
 */
export async function persistEphemeralSharedAssetsToIdb() {
  const partEntries = Array.from(_ephemeralParts.entries());
  const glbEntries = Array.from(_ephemeralGlbs.entries());
  const handledIds = new Set();
  let savedCount = 0;

  for (const [pid, rec] of partEntries) {
    handledIds.add(pid);
    const glbBytes = _ephemeralGlbs.get(pid) || null;
    const res = await saveCustomPartIdb(rec.part, glbBytes, rec.thumbDataUrl || null);
    if (res?.ok) savedCount++;
  }

  for (const [pid, glbBytes] of glbEntries) {
    if (handledIds.has(pid)) continue;
    const res = await saveCustomPartIdb({ id: pid, name: pid }, glbBytes, null);
    if (res?.ok) savedCount++;
  }

  clearEphemeralSharedAssets();
  return { ok: true, savedCount };
}

async function _readRawGlbByPartId(partId) {
  const pid = _normalizePartId(partId);
  if (!pid) return null;
  if (_ephemeralGlbs.has(pid)) return _ephemeralGlbs.get(pid);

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
  return _extractGlbBytesOrBlob(glbRec);
}

function _collectCustomIdsFromItem(item, outIds) {
  if (!item || typeof item !== 'object') return;
  if (_isIdbGlbUri(item.glbUrl)) {
    const pid = _normalizePartId(item.glbUrl);
    if (pid) outIds.add(pid);
  }
  if (_isIdbGlbUri(item.model)) {
    const pid = _normalizePartId(item.model);
    if (pid) outIds.add(pid);
  }
  if (_isIdbGlbUri(item.meshUrl)) {
    const pid = _normalizePartId(item.meshUrl);
    if (pid) outIds.add(pid);
  }
  if (typeof item.libId === 'string' && item.libId.trim()) {
    const pid = _normalizePartId(item.libId);
    if (pid) outIds.add(pid);
  }
  if (typeof item.tplId === 'string' && item.tplId.trim().startsWith('lib:')) {
    const pid = _normalizePartId(item.tplId.trim().slice(4));
    if (pid) outIds.add(pid);
  }
}

/**
 * Thu thập toàn bộ metadata thiết bị tùy chỉnh và byte nhị phân GLB được tham chiếu trong dự án để đóng gói chia sẻ / xuất .fcad.
 */
export async function collectReferencedCustomAssets(projectObj) {
  const proj = projectObj && typeof projectObj === 'object' ? projectObj : {};
  const partsList = Array.isArray(proj.parts)
    ? proj.parts
    : (Array.isArray(proj.factory?.parts) ? proj.factory.parts : []);
  const catalogList = Array.isArray(proj.customCatalog)
    ? proj.customCatalog
    : (Array.isArray(proj.factory?.customCatalog) ? proj.factory.customCatalog : []);

  const referencedIds = new Set();
  for (const p of partsList) {
    _collectCustomIdsFromItem(p, referencedIds);
  }

  const catalogById = new Map();
  for (const c of catalogList) {
    if (!c || typeof c !== 'object') continue;
    _collectCustomIdsFromItem(c, referencedIds);
    const hasIdbUrl = _isIdbGlbUri(c.glbUrl) || _isIdbGlbUri(c.model);
    if (hasIdbUrl) {
      const cid = _normalizePartId(
        c.id || c.libId ||
        (typeof c.tplId === 'string' && c.tplId.startsWith('lib:') ? c.tplId.slice(4) : '') ||
        c.glbUrl || c.model
      );
      if (cid) {
        referencedIds.add(cid);
        if (!catalogById.has(cid)) catalogById.set(cid, c);
      }
    }
  }

  if (referencedIds.size === 0) {
    return { customParts: [], glbs: [] };
  }

  const allLoaded = await loadAllCustomPartsIdb();
  const loadedById = new Map();
  if (Array.isArray(allLoaded)) {
    for (const rec of allLoaded) {
      const pid = _normalizePartId(rec?.part?.id);
      if (pid) loadedById.set(pid, rec);
    }
  }

  const customParts = [];
  const glbs = [];

  for (const pid of referencedIds) {
    const loadedRec = loadedById.get(pid) || null;
    const catEntry = catalogById.get(pid) || null;
    let rawGlb = _ephemeralGlbs.get(pid) ?? loadedRec?.glbBytesOrBlob ?? null;
    if (!rawGlb) {
      rawGlb = await _readRawGlbByPartId(pid);
    }
    const normBytes = await _normalizeGlbPayload(rawGlb);
    const cleanBytes = normBytes instanceof Uint8Array && normBytes.byteLength > 0
      ? new Uint8Array(normBytes)
      : null;

    if (!loadedRec && !catEntry && !cleanBytes) {
      continue;
    }

    const basePart = loadedRec?.part
      ? _cloneJsonSafe(loadedRec.part)
      : (catEntry ? _cloneJsonSafe(catEntry) : { id: pid, name: pid });
    basePart.id = pid;
    if (!basePart.glbUrl) {
      basePart.glbUrl = `${IDB_GLB_PREFIX}${pid}`;
    }
    if (!basePart.size && (basePart.l || basePart.w || basePart.h)) {
      basePart.size = {
        l: Number(basePart.l) || 1000,
        w: Number(basePart.w) || 1000,
        h: Number(basePart.h) || 1000
      };
    }
    const thumb = loadedRec?.thumbDataUrl ?? basePart.thumbDataUrl ?? basePart.thumbUrl ?? basePart.thumb ?? null;
    if (thumb) {
      if (!basePart.thumbUrl) basePart.thumbUrl = thumb;
      if (!basePart.thumbDataUrl) basePart.thumbDataUrl = thumb;
    }
    customParts.push(basePart);

    if (cleanBytes) {
      glbs.push({ id: pid, bytes: cleanBytes });
    }
  }

  return { customParts, glbs };
}
