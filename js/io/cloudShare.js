// ==========================================================================
// Chia Sẻ Mặt Bằng Đa Thiết Bị Qua Mã Ngắn & Gói Nhị Phân Gzip (.fcad)
// - Chuẩn hóa mã chia sẻ chữ-số [A-Z0-9][A-Z0-9_-]{0,31} & tạo mã ngẫu nhiên Web Crypto
// - Quản lý khóa sở hữu cục bộ không cần tài khoản (fc_share_owners_v1)
// - Đóng gói / giải nén khung nhị phân "FCAD" v1 + Gzip an toàn chống tràn bộ nhớ
// ==========================================================================

import { parseAndValidateProjectJson, downloadBlob, slugifyName } from './projectStore.js';

export const DEFAULT_SHARE_API_BASE = 'https://factorycad-share-worker.ilexvn.workers.dev';
export const SHARE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;

const SHARE_API_BASE_KEY = 'fc_share_api_base';
const SHARE_OWNERS_KEY = 'fc_share_owners_v1';
const SHARE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const FCAD_FORMAT_VERSION = 1;
const MAX_UNCOMPRESSED_BYTES = 120 * 1024 * 1024; // 120 MB hard cap against zip-bombs

const _memStorage = new Map();

function hasUsableLocalStorage() {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage !== null &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function' &&
      typeof localStorage.removeItem === 'function'
    );
  } catch (_) {
    return false;
  }
}

function readStorageItem(key) {
  if (hasUsableLocalStorage()) {
    try {
      return localStorage.getItem(key);
    } catch (_) {}
  }
  return _memStorage.has(key) ? _memStorage.get(key) : null;
}

function writeStorageItem(key, value) {
  const str = String(value);
  if (hasUsableLocalStorage()) {
    try {
      localStorage.setItem(key, str);
      return;
    } catch (_) {}
  }
  _memStorage.set(key, str);
}

function removeStorageItem(key) {
  _memStorage.delete(key);
  if (hasUsableLocalStorage()) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }
}

function fillCryptoRandomBytes(targetUint8) {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Web Crypto API getRandomValues unavailable');
  }
  return cryptoObj.getRandomValues(targetUint8);
}

// --------------------------------------------------------------------------
// 1. Cấu hình Endpoint Cloud Share Relay
// --------------------------------------------------------------------------

export function getShareApiBase() {
  let candidate = '';
  if (typeof window !== 'undefined' && window && typeof window.__FCAD_SHARE_API_BASE === 'string') {
    candidate = window.__FCAD_SHARE_API_BASE.trim();
  }
  if (!candidate) {
    const saved = readStorageItem(SHARE_API_BASE_KEY);
    if (typeof saved === 'string') candidate = saved.trim();
  }
  const trimmed = candidate.replace(/\/+$/, '');
  return trimmed || DEFAULT_SHARE_API_BASE;
}

export function setShareApiBase(url) {
  const trimmed = String(url ?? '').trim().replace(/\/+$/, '');
  if (trimmed) {
    writeStorageItem(SHARE_API_BASE_KEY, trimmed);
  } else {
    removeStorageItem(SHARE_API_BASE_KEY);
  }
  return getShareApiBase();
}

// --------------------------------------------------------------------------
// 2. Tiện ích chuẩn hóa & sinh Mã Chia Sẻ (Share Code)
// --------------------------------------------------------------------------

export function normalizeShareCode(raw) {
  const normalized = String(raw ?? '').trim().toUpperCase();
  return SHARE_CODE_REGEX.test(normalized) ? normalized : '';
}

export function isValidShareCode(raw) {
  return Boolean(normalizeShareCode(raw));
}

export function generateRandomShareCode() {
  const rnd = fillCryptoRandomBytes(new Uint8Array(6));
  let out = '';
  for (let i = 0; i < 6; i++) {
    if (i === 3) out += '-';
    out += SHARE_CODE_ALPHABET[rnd[i] & 31];
  }
  return out;
}

// --------------------------------------------------------------------------
// 3. Sổ đăng ký Owner Token cục bộ không cần tài khoản (fc_share_owners_v1)
// --------------------------------------------------------------------------

function readOwnerRegistry() {
  const raw = readStorageItem(SHARE_OWNERS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch (_) {}
  return {};
}

function writeOwnerRegistry(mapObj) {
  writeStorageItem(SHARE_OWNERS_KEY, JSON.stringify(mapObj || {}));
}

export function getSavedShareRecord(code) {
  const normCode = normalizeShareCode(code);
  if (!normCode) return null;
  const reg = readOwnerRegistry();
  const rec = reg[normCode];
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  return {
    code: normCode,
    ownerToken: String(rec.ownerToken || ''),
    mode: rec.mode === 'allow_clone' ? 'allow_clone' : 'view_only',
    title: String(rec.title || ''),
    updatedAt: Number(rec.updatedAt) || 0
  };
}

export function saveLocalShareRecord({ code, ownerToken, mode, title, updatedAt } = {}) {
  const normCode = normalizeShareCode(code);
  if (!normCode) return null;
  const reg = readOwnerRegistry();
  const prev = reg[normCode] && typeof reg[normCode] === 'object' ? reg[normCode] : {};
  const nextMode = (mode ?? prev.mode) === 'allow_clone' ? 'allow_clone' : 'view_only';
  const nextUpdatedAt = Number(updatedAt) > 0 ? Number(updatedAt) : (Number(prev.updatedAt) || Date.now());
  const nextRecord = {
    code: normCode,
    ownerToken: String(ownerToken || prev.ownerToken || '').trim(),
    mode: nextMode,
    title: String(title ?? prev.title ?? ''),
    updatedAt: nextUpdatedAt
  };
  reg[normCode] = nextRecord;
  writeOwnerRegistry(reg);
  return { ...nextRecord };
}

export function getOrCreateOwnerToken(code) {
  const normCode = normalizeShareCode(code);
  if (!normCode) return '';
  const existing = getSavedShareRecord(normCode);
  if (existing && typeof existing.ownerToken === 'string' && existing.ownerToken.trim().length >= 24) {
    return existing.ownerToken.trim();
  }
  const rnd = fillCryptoRandomBytes(new Uint8Array(24));
  let token = '';
  for (let i = 0; i < rnd.length; i++) {
    token += rnd[i].toString(16).padStart(2, '0');
  }
  saveLocalShareRecord({
    code: normCode,
    ownerToken: token,
    mode: existing?.mode || 'view_only',
    title: existing?.title || '',
    updatedAt: existing?.updatedAt || Date.now()
  });
  return token;
}

export function listSavedShareRecords() {
  const reg = readOwnerRegistry();
  const out = [];
  for (const [rawKey, rec] of Object.entries(reg)) {
    const normCode = normalizeShareCode(rec?.code || rawKey);
    if (!normCode || !rec || typeof rec !== 'object') continue;
    out.push({
      code: normCode,
      ownerToken: String(rec.ownerToken || ''),
      mode: rec.mode === 'allow_clone' ? 'allow_clone' : 'view_only',
      title: String(rec.title || ''),
      updatedAt: Number(rec.updatedAt) || 0
    });
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

export function removeLocalShareRecord(code) {
  const normCode = normalizeShareCode(code);
  if (!normCode) return false;
  const reg = readOwnerRegistry();
  if (!Object.prototype.hasOwnProperty.call(reg, normCode)) return false;
  delete reg[normCode];
  writeOwnerRegistry(reg);
  return true;
}

// --------------------------------------------------------------------------
// 4. Đóng gói & Giải nén gói nhị phân ".fcad" (FCAD v1 + Gzip)
// --------------------------------------------------------------------------

function concatByteChunks(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function toUint8Bytes(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  return null;
}

async function gzipCompressBytes(rawBytes) {
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  let writeErr = null;
  const writeTask = (async () => {
    try {
      await writer.write(rawBytes);
      await writer.close();
    } catch (err) {
      writeErr = err;
    }
  })();

  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writeTask;
  if (writeErr) throw writeErr;
  return concatByteChunks(chunks, total);
}

async function gzipDecompressBounded(gzBytes, maxBytes = MAX_UNCOMPRESSED_BYTES) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('GZIP_UNSUPPORTED');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  let writeErr = null;
  const writeTask = (async () => {
    try {
      await writer.write(gzBytes);
      await writer.close();
    } catch (err) {
      writeErr = err;
    }
  })();

  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel('MAX_UNCOMPRESSED_BYTES'); } catch (_) {}
          try { await writer.abort('MAX_UNCOMPRESSED_BYTES'); } catch (_) {}
          await writeTask;
          throw new Error('BUNDLE_TOO_LARGE');
        }
        chunks.push(value);
      }
    }
  } catch (readErr) {
    try { await writer.abort(); } catch (_) {}
    await writeTask;
    throw readErr;
  }

  await writeTask;
  if (writeErr) throw writeErr;
  return concatByteChunks(chunks, total);
}

function invalidBundleResult(errorCode = 'INVALID_BUNDLE') {
  return {
    ok: false,
    project: null,
    customParts: [],
    glbs: [],
    error: errorCode
  };
}

export async function packShareBundle(
  projectObj,
  customAssets = { customParts: [], glbs: [] },
  { compress = true } = {}
) {
  const validated = parseAndValidateProjectJson(projectObj);
  if (!validated.ok) {
    return {
      ok: false,
      bytes: null,
      rawByteLength: 0,
      compressedByteLength: 0,
      error: validated.error || 'INVALID_PROJECT'
    };
  }

  const customParts = Array.isArray(customAssets?.customParts)
    ? customAssets.customParts.filter(cp => cp && typeof cp === 'object')
    : [];
  const rawGlbs = Array.isArray(customAssets?.glbs) ? customAssets.glbs : [];

  const glbIndex = [];
  const glbChunks = [];
  let payloadByteLength = 0;

  for (let i = 0; i < rawGlbs.length; i++) {
    const item = rawGlbs[i];
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? item.partId ?? '').trim();
    if (!id) continue;
    const bytes = await toUint8Bytes(item.bytes ?? item.data ?? item.buffer ?? item.blob ?? null);
    if (!bytes || bytes.byteLength <= 0) continue;
    glbIndex.push({
      id,
      offset: payloadByteLength,
      byteLength: bytes.byteLength
    });
    glbChunks.push(bytes);
    payloadByteLength += bytes.byteLength;
  }

  const headerObj = {
    format: 'fcad-v1',
    exportedAt: Date.now(),
    project: validated.project,
    customParts,
    glbIndex
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(headerObj));
  const rawByteLength = 12 + headerBytes.byteLength + payloadByteLength;
  const rawFrame = new Uint8Array(rawByteLength);

  // Bytes 0..3: ASCII magic "FCAD" (0x46, 0x43, 0x41, 0x44)
  rawFrame[0] = 0x46;
  rawFrame[1] = 0x43;
  rawFrame[2] = 0x41;
  rawFrame[3] = 0x44;

  const view = new DataView(rawFrame.buffer, rawFrame.byteOffset, rawFrame.byteLength);
  view.setUint32(4, FCAD_FORMAT_VERSION, true);
  view.setUint32(8, headerBytes.byteLength, true);
  rawFrame.set(headerBytes, 12);

  let writeOffset = 12 + headerBytes.byteLength;
  for (let i = 0; i < glbChunks.length; i++) {
    rawFrame.set(glbChunks[i], writeOffset);
    writeOffset += glbChunks[i].byteLength;
  }

  let finalBytes = rawFrame;
  if (compress && typeof CompressionStream === 'function') {
    finalBytes = await gzipCompressBytes(rawFrame);
  }

  return {
    ok: true,
    bytes: finalBytes,
    rawByteLength,
    compressedByteLength: finalBytes.byteLength,
    error: null
  };
}

function firstNonWhitespaceByte(bytes) {
  let idx = 0;
  // Bỏ qua UTF-8 BOM nếu có
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    idx = 3;
  }
  while (idx < bytes.byteLength) {
    const b = bytes[idx];
    if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return b;
    idx += 1;
  }
  return -1;
}

export async function unpackShareBundle(inputBytesOrBuffer) {
  try {
    let bytes = await toUint8Bytes(inputBytesOrBuffer);
    if (!bytes || bytes.byteLength === 0) {
      return invalidBundleResult('INVALID_BUNDLE');
    }
    if (bytes.byteLength > MAX_UNCOMPRESSED_BYTES) {
      return invalidBundleResult('INVALID_BUNDLE');
    }

    // Tự động giải nén Gzip có giới hạn dung lượng (magic 0x1F 0x8B)
    if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      bytes = await gzipDecompressBounded(bytes, MAX_UNCOMPRESSED_BYTES);
    }

    if (!bytes || bytes.byteLength === 0) {
      return invalidBundleResult('INVALID_BUNDLE');
    }

    // Khung nhị phân "FCAD" (0x46, 0x43, 0x41, 0x44)
    if (
      bytes.byteLength >= 12 &&
      bytes[0] === 0x46 &&
      bytes[1] === 0x43 &&
      bytes[2] === 0x41 &&
      bytes[3] === 0x44
    ) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const version = view.getUint32(4, true);
      const headerByteLength = view.getUint32(8, true);
      if (version !== FCAD_FORMAT_VERSION || headerByteLength === 0 || 12 + headerByteLength > bytes.byteLength) {
        return invalidBundleResult('INVALID_BUNDLE');
      }

      const headerText = new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(12, 12 + headerByteLength)
      );
      const header = JSON.parse(headerText);
      if (!header || typeof header !== 'object' || Array.isArray(header)) {
        return invalidBundleResult('INVALID_BUNDLE');
      }

      const validated = parseAndValidateProjectJson(header.project);
      if (!validated.ok) {
        return invalidBundleResult('INVALID_BUNDLE');
      }

      const payloadStart = 12 + headerByteLength;
      const rawIndex = Array.isArray(header.glbIndex) ? header.glbIndex : [];
      const glbs = [];
      for (let i = 0; i < rawIndex.length; i++) {
        const entry = rawIndex[i];
        if (!entry || typeof entry !== 'object') return invalidBundleResult('INVALID_BUNDLE');
        const id = String(entry.id ?? '').trim();
        const off = Number(entry.offset);
        const len = Number(entry.byteLength);
        if (
          !id ||
          !Number.isInteger(off) ||
          off < 0 ||
          !Number.isInteger(len) ||
          len < 0 ||
          payloadStart + off + len > bytes.byteLength
        ) {
          return invalidBundleResult('INVALID_BUNDLE');
        }
        glbs.push({
          id,
          bytes: bytes.slice(payloadStart + off, payloadStart + off + len)
        });
      }

      const customParts = Array.isArray(header.customParts)
        ? header.customParts.filter(cp => cp && typeof cp === 'object' && !Array.isArray(cp))
        : [];

      return {
        ok: true,
        project: validated.project,
        customParts,
        glbs,
        exportedAt: Number(header.exportedAt) || 0,
        error: null
      };
    }

    // Hỗ trợ tương thích tệp JSON thuần (.factory.json bắt đầu bằng '{')
    if (firstNonWhitespaceByte(bytes) === 0x7b) {
      const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const validated = parseAndValidateProjectJson(jsonText);
      if (!validated.ok) {
        return invalidBundleResult('INVALID_BUNDLE');
      }
      return {
        ok: true,
        project: validated.project,
        customParts: [],
        glbs: [],
        exportedAt: 0,
        error: null
      };
    }

    return invalidBundleResult('INVALID_BUNDLE');
  } catch (_) {
    return invalidBundleResult('INVALID_BUNDLE');
  }
}

// --------------------------------------------------------------------------
// 5. Giao tiếp HTTP với Cloud Share Relay (PUT / GET / DELETE)
// --------------------------------------------------------------------------

function resolveEndpointBase(apiBase) {
  const explicit = String(apiBase ?? '').trim().replace(/\/+$/, '');
  return explicit || getShareApiBase();
}

function safeDecodeTitle(rawHeaderVal) {
  const s = String(rawHeaderVal ?? '').trim();
  if (!s) return '';
  try {
    return decodeURIComponent(s);
  } catch (_) {
    return s;
  }
}

export async function publishShareBundle({
  code,
  mode = 'view_only',
  title = '',
  bundleBytes,
  ownerToken = '',
  apiBase = '',
  signal
} = {}) {
  const normCode = normalizeShareCode(code);
  if (!normCode) {
    return { ok: false, status: 400, code: '', error: 'INVALID_CODE' };
  }

  const payload = await toUint8Bytes(bundleBytes);
  if (!payload || payload.byteLength === 0) {
    return { ok: false, status: 400, code: normCode, error: 'INVALID_BUNDLE' };
  }

  const cleanMode = mode === 'allow_clone' ? 'allow_clone' : 'view_only';
  const cleanTitle = String(title || 'Factory Layout').trim().slice(0, 120) || 'Factory Layout';
  const token = String(ownerToken || '').trim() || getOrCreateOwnerToken(normCode);
  const base = resolveEndpointBase(apiBase);
  const url = `${base}/api/share/${encodeURIComponent(normCode)}`;

  let resp;
  try {
    const fetchOpts = {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Owner-Token': token,
        'X-Share-Mode': cleanMode,
        'X-Project-Title': encodeURIComponent(cleanTitle),
        'X-Bundle-Version': '1'
      },
      body: payload
    };
    if (signal) fetchOpts.signal = signal;
    resp = await fetch(url, fetchOpts);
  } catch (_) {
    return { ok: false, status: 0, code: normCode, error: 'NETWORK_ERROR' };
  }

  let data = {};
  try {
    data = (await resp.json()) || {};
  } catch (_) {}

  if (resp.ok) {
    const updatedAt = Number(data.updatedAt) > 0 ? Number(data.updatedAt) : Date.now();
    saveLocalShareRecord({
      code: normCode,
      ownerToken: token,
      mode: cleanMode,
      title: cleanTitle,
      updatedAt
    });
    return {
      ok: true,
      status: resp.status,
      code: normCode,
      mode: cleanMode,
      created: Boolean(data.created),
      updated: Boolean(data.updated),
      sizeBytes: payload.byteLength,
      updatedAt,
      error: null
    };
  }

  let errCode = typeof data.error === 'string' && data.error ? data.error : `HTTP_${resp.status}`;
  if (resp.status === 409) errCode = 'CODE_TAKEN';
  else if (resp.status === 413) errCode = 'PAYLOAD_TOO_LARGE';

  return {
    ok: false,
    status: resp.status,
    code: normCode,
    error: errCode
  };
}

export async function fetchShareBundle(code, { apiBase = '', signal } = {}) {
  const normCode = normalizeShareCode(code);
  if (!normCode) {
    return { ok: false, status: 400, code: '', error: 'INVALID_CODE' };
  }

  const base = resolveEndpointBase(apiBase);
  const url = `${base}/api/share/${encodeURIComponent(normCode)}`;

  let resp;
  try {
    const fetchOpts = { method: 'GET' };
    if (signal) fetchOpts.signal = signal;
    resp = await fetch(url, fetchOpts);
  } catch (_) {
    return { ok: false, status: 0, code: normCode, error: 'NETWORK_ERROR' };
  }

  if (resp.status === 404) {
    return { ok: false, status: 404, code: normCode, error: 'NOT_FOUND' };
  }
  if (!resp.ok) {
    return { ok: false, status: resp.status, code: normCode, error: `HTTP_${resp.status}` };
  }

  const rawMode = resp.headers?.get?.('X-Share-Mode') || resp.headers?.get?.('x-share-mode') || 'view_only';
  const mode = rawMode === 'allow_clone' ? 'allow_clone' : 'view_only';
  const rawTitle = resp.headers?.get?.('X-Project-Title') || resp.headers?.get?.('x-project-title') || '';
  const rawUpdated = resp.headers?.get?.('X-Updated-At') || resp.headers?.get?.('x-updated-at') || '0';
  const updatedAt = Number(rawUpdated) || 0;

  let rawBytes;
  try {
    rawBytes = new Uint8Array(await resp.arrayBuffer());
  } catch (_) {
    return { ok: false, status: 502, code: normCode, error: 'NETWORK_ERROR' };
  }

  const unpacked = await unpackShareBundle(rawBytes);
  if (!unpacked.ok) {
    return {
      ok: false,
      status: 422,
      code: normCode,
      error: unpacked.error || 'INVALID_BUNDLE'
    };
  }

  const title = safeDecodeTitle(rawTitle) || String(unpacked.project?.meta?.name || '');
  return {
    ok: true,
    status: 200,
    code: normCode,
    mode,
    title,
    updatedAt,
    project: unpacked.project,
    customParts: unpacked.customParts,
    glbs: unpacked.glbs,
    error: null
  };
}

export async function deleteShareCode(code, { ownerToken = '', apiBase = '', signal } = {}) {
  const normCode = normalizeShareCode(code);
  if (!normCode) {
    return { ok: false, status: 400, code: '', error: 'INVALID_CODE' };
  }

  const token = String(ownerToken || '').trim() || getSavedShareRecord(normCode)?.ownerToken || '';
  const base = resolveEndpointBase(apiBase);
  const url = `${base}/api/share/${encodeURIComponent(normCode)}`;

  let resp;
  try {
    const fetchOpts = {
      method: 'DELETE',
      headers: {
        'X-Owner-Token': token
      }
    };
    if (signal) fetchOpts.signal = signal;
    resp = await fetch(url, fetchOpts);
  } catch (_) {
    return { ok: false, status: 0, code: normCode, error: 'NETWORK_ERROR' };
  }

  if (resp.ok) {
    removeLocalShareRecord(normCode);
    return { ok: true, code: normCode };
  }

  if (resp.status === 404) {
    return { ok: false, status: 404, code: normCode, error: 'NOT_FOUND' };
  }
  if (resp.status === 403 || resp.status === 409) {
    return { ok: false, status: resp.status, code: normCode, error: 'FORBIDDEN' };
  }
  return { ok: false, status: resp.status, code: normCode, error: `HTTP_${resp.status}` };
}

// --------------------------------------------------------------------------
// 6. Tiện ích tạo URL chia sẻ & tải tệp ngoại tuyến (.fcad)
// --------------------------------------------------------------------------

export function buildShareUrl(code, baseHref = '') {
  const normCode = normalizeShareCode(code);
  const defaultBase =
    typeof window !== 'undefined' && window?.location?.href
      ? window.location.href
      : 'https://vnphong1912.github.io/ModelLayout/';
  const url = new URL(String(baseHref || '').trim() || defaultBase);
  url.searchParams.delete('showcase');
  if (normCode) {
    url.searchParams.set('share', normCode);
  } else {
    url.searchParams.delete('share');
  }
  url.hash = '';
  return url.toString();
}

export function downloadFcadBundle(bundleBytes, projectName = 'factory_layout') {
  const bytes = bundleBytes instanceof Uint8Array
    ? bundleBytes
    : new Uint8Array(bundleBytes || 0);
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const filename = `${slugifyName(projectName)}.fcad`;
  downloadBlob(blob, filename);
  return filename;
}
