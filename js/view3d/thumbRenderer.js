// ==========================================================================
// Studio 3D Thumbnail Renderer (Offscreen WebGL Isometric Previewer)
// Tự động chụp ảnh 3D thật từ toàn bộ mô hình .glb & Parametric Modules
// cho bảng chọn thiết bị trực quan (nhìn ảnh biết ngay, không cần đọc chữ dài).
// ==========================================================================

import { getParametricModuleForPart } from '../parts/registry.js';
import { BELT_CONVEYOR_1M_MODULE } from '../parts/beltConveyor1m.js';
import { getLocalizedAssetName } from '../core/i18n.js';
import { isStairPart, isRailingPart, isPartitionPart, isTrashChutePart } from '../core/snap.js';
import { buildArchitecturalPartMesh } from './scene3d.js';

export const BATCH_OP_ASSET_ID = 'OPR_BATCH_MULTI_01';

/**
 * Rút gọn tên hiển thị dưới thẻ ảnh 3D cho thật gọn mắt (tên đầy đủ + kích thước hiện ở tooltip).
 */
export function compactCatalogTitle(tpl) {
  if (!tpl) return '';
  const loc = getLocalizedAssetName(tpl, true);
  if (loc) return loc;
  if (tpl.shortName) return tpl.shortName;
  const aid = String(tpl.assetId || '');
  let s = String(tpl.name || aid || '').trim();
  const stripped = s.replace(/\s*\([^)]{6,}\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (stripped.length >= 4) s = stripped;
  return s;
}

export class StudioThumbRenderer {
  constructor() {
    this._cache = new Map(); // cacheKey -> dataUrl
    this._pendingTargets = new Map(); // cacheKey -> Set<{ imgEl, fallbackEl }>
    this._queue = []; // Array<{ key, tpl, THREE, modelCache }>
    this._queuedKeys = new Set();
    this._rafId = 0;
    this._renderer = null;
    this._scene = null;
    this._cam = null;
    this._width = 160;
    this._height = 120;
    this._disabled = false;
    this._idleReleaseTimer = null;
    this._idleReleaseCbId = null;
    this._busyGuard = null;
    this._webpSupported = null;
  }

  setBusyGuard(fn) {
    this._busyGuard = typeof fn === 'function' ? fn : null;
  }

  _cancelIdleRelease() {
    if (this._idleReleaseTimer) {
      clearTimeout(this._idleReleaseTimer);
      this._idleReleaseTimer = null;
    }
    if (this._idleReleaseCbId != null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this._idleReleaseCbId);
      this._idleReleaseCbId = null;
    }
  }

  _disposeRenderer() {
    this._cancelIdleRelease();
    if (!this._renderer) return;
    try {
      this._renderer.renderLists?.dispose?.();
      this._renderer.forceContextLoss?.();
      this._renderer.dispose?.();
    } catch (_) { /* ignore */ }
    this._renderer = null;
    this._scene = null;
    this._cam = null;
  }

  _scheduleIdleContextRelease(delayMs = 1200) {
    this._cancelIdleRelease();
    if (!this._renderer || this._queue.length > 0) return;
    this._idleReleaseTimer = setTimeout(() => {
      this._idleReleaseTimer = null;
      if (!this._renderer || this._queue.length > 0) return;
      if (this._busyGuard?.()) {
        this._scheduleIdleContextRelease(1500);
        return;
      }
      const finalize = () => {
        this._idleReleaseCbId = null;
        if (!this._renderer || this._queue.length > 0) return;
        if (this._busyGuard?.()) {
          this._scheduleIdleContextRelease(1500);
          return;
        }
        this._disposeRenderer();
      };
      if (typeof requestIdleCallback === 'function') {
        this._idleReleaseCbId = requestIdleCallback(finalize, { timeout: 2500 });
      } else {
        finalize();
      }
    }, delayMs);
  }

  _ensureRenderer(THREE) {
    if (this._disabled || !THREE || typeof document === 'undefined') return false;
    if (this._renderer) return true;
    try {
      this._renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'low-power'
      });
      this._renderer.setSize(this._width, this._height, false);
      this._renderer.setPixelRatio(1);
      if ('outputColorSpace' in this._renderer && THREE.SRGBColorSpace) {
        this._renderer.outputColorSpace = THREE.SRGBColorSpace;
      }
      if ('toneMapping' in this._renderer && THREE.ACESFilmicToneMapping !== undefined) {
        this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this._renderer.toneMappingExposure = 1.12;
      }

      this._scene = new THREE.Scene();
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.35);
      this._scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
      keyLight.position.set(5.5, 8.5, 6.5);
      this._scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
      rimLight.position.set(-6, 4.5, -5);
      this._scene.add(rimLight);

      const fillLight = new THREE.DirectionalLight(0xfef3c7, 0.35);
      fillLight.position.set(-4, 2, 6);
      this._scene.add(fillLight);

      this._cam = new THREE.PerspectiveCamera(34, this._width / this._height, 0.02, 200);
      return true;
    } catch (_) {
      this._disabled = true;
      return false;
    }
  }

  getCacheKey(tpl) {
    if (!tpl) return '';
    return String(tpl.assetId || tpl.moduleId || tpl.tplId || tpl.name || '');
  }

  getCached(tpl) {
    if (!tpl) return null;
    if (tpl.thumbUrl) return tpl.thumbUrl;
    const key = this.getCacheKey(tpl);
    return this._cache.get(key) || null;
  }

  evictPartIds(partIds = []) {
    if (!partIds) return 0;
    let removed = 0;
    for (const raw of partIds) {
      let pid = String(raw || '').trim();
      if (!pid) continue;
      if (pid.startsWith('idb://glb/')) pid = pid.slice(10).trim();
      if (pid.startsWith('lib:')) pid = pid.slice(4).trim();
      if (!pid) continue;
      for (const key of [pid, `lib:${pid}`]) {
        if (this._cache.delete(key)) removed += 1;
        this._pendingTargets.delete(key);
        this._queuedKeys.delete(key);
      }
    }
    return removed;
  }

  /**
   * Đăng ký 1 thẻ <img> trong danh mục để nhận ảnh 3D studio bất đồng bộ (mượt 60fps).
   */
  requestThumbnail(tpl, imgEl, fallbackEl, THREE, modelCache) {
    if (!tpl || !imgEl) return;
    if (tpl.thumbUrl) {
      this._applyToEl(imgEl, fallbackEl, tpl.thumbUrl);
      return;
    }
    const key = this.getCacheKey(tpl);
    if (!key) return;
    const cached = this._cache.get(key);
    if (cached) {
      this._applyToEl(imgEl, fallbackEl, cached);
      return;
    }
    if (!THREE) return;

    let set = this._pendingTargets.get(key);
    if (!set) {
      set = new Set();
      this._pendingTargets.set(key, set);
    }
    set.add({ imgEl, fallbackEl });

    if (!this._queuedKeys.has(key)) {
      this._queuedKeys.add(key);
      this._queue.push({ key, tpl, THREE, modelCache });
      this._scheduleFlush();
    }
  }

  _applyToEl(imgEl, fallbackEl, dataUrl) {
    if (!imgEl || !dataUrl) return;
    imgEl.src = dataUrl;
    imgEl.style.display = 'block';
    if (fallbackEl) fallbackEl.style.display = 'none';
  }

  _notifyReady(key, dataUrl, tpl) {
    if (!dataUrl) return;
    this._cache.set(key, dataUrl);
    if (tpl && !tpl.thumbUrl) tpl.thumbUrl = dataUrl;
    const targets = this._pendingTargets.get(key);
    if (!targets) return;
    for (const { imgEl, fallbackEl } of targets) {
      if (imgEl && imgEl.isConnected) {
        this._applyToEl(imgEl, fallbackEl, dataUrl);
      }
    }
    this._pendingTargets.delete(key);
  }

  _scheduleFlush() {
    this._cancelIdleRelease();
    if (this._rafId || typeof requestAnimationFrame !== 'function') return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      this._processBatch(3);
      if (this._queue.length) this._scheduleFlush();
      else this._scheduleIdleContextRelease();
    });
  }

  _processBatch(limit = 3) {
    let processed = 0;
    while (this._queue.length && processed < limit) {
      const job = this._queue.shift();
      this._queuedKeys.delete(job.key);
      if (!job) continue;
      if (this._cache.has(job.key)) {
        this._notifyReady(job.key, this._cache.get(job.key), job.tpl);
        continue;
      }
      // Bỏ qua nếu tất cả thẻ chờ đã bị gỡ khỏi DOM
      const targets = this._pendingTargets.get(job.key);
      if (!targets || !Array.from(targets).some(t => t.imgEl && t.imgEl.isConnected)) {
        this._pendingTargets.delete(job.key);
        continue;
      }
      this._renderJob(job);
      processed += 1;
    }
  }

  _buildStylizedOperator(THREE, coatColor = 0x38bdf8) {
    const g = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.65 });
    const coatMat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.55 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xe0f2fe, roughness: 0.5 });

    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.72, 10), pantsMat);
    legL.position.set(-0.09, 0.36, 0);
    const legR = legL.clone();
    legR.position.x = 0.09;
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.56, 0.2), coatMat);
    torso.position.set(0, 1.0, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skinMat);
    head.position.set(0, 1.43, 0);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), capMat);
    cap.position.set(0, 1.46, 0);
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.5, 8), coatMat);
    armL.position.set(-0.22, 0.98, 0.04);
    armL.rotation.x = -0.22;
    const armR = armL.clone();
    armR.position.x = 0.22;
    g.add(legL, legR, torso, head, cap, armL, armR);
    return g;
  }

  _buildBatchOperatorsPreview(THREE, modelCache, onUpgradeReady) {
    const grp = new THREE.Group();
    // Khay đế màu xanh ngọc biểu thị cụm 3 OP đứng hàng loạt theo chuyền
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.45, metalness: 0.15 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.05, 0.72), baseMat);
    base.position.set(0, 0.025, 0);
    grp.add(base);

    const offsets = [
      { x: -0.54, z: -0.05, rotY: 0.12, coat: 0x38bdf8 },
      { x: 0.0, z: 0.06, rotY: 0.0, coat: 0x14b8a6 },
      { x: 0.54, z: -0.05, rotY: -0.12, coat: 0x38bdf8 }
    ];

    let waitingGlb = false;
    for (const o of offsets) {
      let figure = null;
      if (modelCache) {
        const res = modelCache.instantiateFromUrl(
          THREE,
          'OPR_OPERATOR_01',
          './assets/glb/OPR_OPERATOR_01.glb',
          { x: 0.56, y: 1.68, z: 0.44 },
          '__thumb__',
          false,
          null,
          () => { if (onUpgradeReady) onUpgradeReady(); },
          []
        );
        if (res?.object) figure = res.object;
        else waitingGlb = true;
      }
      if (!figure) figure = this._buildStylizedOperator(THREE, o.coat);
      figure.position.set(o.x, 0.05, o.z);
      figure.rotation.y = o.rotY;
      grp.add(figure);
    }
    return { object: grp, isFinal: !waitingGlb };
  }

  _buildProceduralFallback(THREE, tpl) {
    const L = Math.max(0.25, Number(tpl.l || 1000) * 0.001);
    const W = Math.max(0.25, Number(tpl.w || 800) * 0.001);
    const H = Math.max(0.2, Number(tpl.h || 900) * 0.001);
    const g = new THREE.Group();
    const mainMat = new THREE.MeshStandardMaterial({
      color: tpl.color || '#38bdf8',
      roughness: 0.48,
      metalness: 0.18
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.35
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(L, H * 0.86, W), mainMat);
    body.position.y = H * 0.52;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(L * 0.94, H * 0.12, W * 0.94), darkMat);
    plinth.position.y = H * 0.06;
    g.add(plinth, body);
    return g;
  }

  _buildObjectForTpl(THREE, tpl, modelCache, onGlbReady) {
    // 1. Khối đặc biệt "Nhiều OP (Hàng loạt)" — 3 công nhân đứng cạnh nhau trong 1 ô!
    if (tpl.isBatchOp || tpl.assetId === BATCH_OP_ASSET_ID) {
      return this._buildBatchOperatorsPreview(THREE, modelCache, onGlbReady);
    }

    // 1b. Cầu thang (S1–S6), Lan can (R1–R6), Vách ngăn (P1–P6), Cột thép H, Cửa & Cửa sổ thủ tục — render 3D thật chuẩn PBR
    // Lưu ý: bỏ qua cửa/cửa sổ có file .glb thật (VD: FAC_DOOR_STEEL_DBL_01, FAC_WINDOW_ALU_DARK_01) để bước 3 chụp đúng mô hình GLB!
    const hasCustomGlb = Boolean(tpl.meshUrl || tpl.contract?.mesh_url || tpl.glbUrl);
    if (
      isStairPart(tpl) ||
      isRailingPart(tpl) ||
      isPartitionPart(tpl) ||
      isTrashChutePart(tpl) ||
      (!hasCustomGlb && ['column', 'door', 'roller_door', 'window'].includes(tpl.shape))
    ) {
      try {
        const sample = { ...tpl, id: '__thumb__' };
        return { object: buildArchitecturalPartMesh(THREE, sample, { isThumb: true }), isFinal: true };
      } catch (_) { /* fallback below */ }
    }

    // 2. Khối Parametric chi tiết cao (Băng tải phẳng, PTH, Bánh xe, Hồi Jig, Bi lăn, Cong, Giá liệu)
    const paramMod = getParametricModuleForPart(tpl) ||
      ((tpl.shape === 'conveyor' || tpl.assetId === 'CNV_JIG_RETURN_01') ? BELT_CONVEYOR_1M_MODULE : null);
    if (paramMod && typeof paramMod.build3D === 'function') {
      try {
        const sample = { ...tpl, id: '__thumb__' };
        return { object: paramMod.build3D(THREE, sample), isFinal: true };
      } catch (_) { /* fallback below */ }
    }

    // 3. Asset Contract .glb thật chuẩn SI (giữ nguyên idb://, blob:, data:)
    const rawUrl = tpl.meshUrl || tpl.contract?.mesh_url || tpl.glbUrl ||
      (tpl.model ? (tpl.base !== undefined ? `${tpl.base}${tpl.model}` : tpl.model) : '');
    if (rawUrl && modelCache) {
      const cleanUrl = (
        rawUrl.startsWith('./') ||
        rawUrl.startsWith('/') ||
        rawUrl.startsWith('idb://') ||
        rawUrl.startsWith('blob:') ||
        rawUrl.startsWith('data:') ||
        rawUrl.startsWith('http://') ||
        rawUrl.startsWith('https://')
      ) ? rawUrl : `./${rawUrl}`;
      const L = Math.max(0.15, Number(tpl.l || 1000) * 0.001);
      const W = Math.max(0.15, Number(tpl.w || 800) * 0.001);
      const H = Math.max(0.15, Number(tpl.h || 900) * 0.001);
      const res = modelCache.instantiateFromUrl(
        THREE,
        tpl.assetId || cleanUrl,
        cleanUrl,
        { x: L, y: H, z: W },
        '__thumb__',
        false,
        null,
        onGlbReady,
        []
      );
      if (res?.object) {
        return { object: res.object, isFinal: true };
      }
      return { object: null, isFinal: false };
    }

    // 4. Fallback hình khối 3D sạch
    return { object: this._buildProceduralFallback(THREE, tpl), isFinal: true };
  }

  _renderObjectToDataUrl(THREE, obj, isBatchOp = false) {
    if (!this._ensureRenderer(THREE) || !obj) return null;
    const holder = new THREE.Group();
    holder.add(obj);
    this._scene.add(holder);
    holder.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(holder);
    if (box.isEmpty()) {
      this._scene.remove(holder);
      return null;
    }
    const center = new THREE.Vector3();
    const span = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(span);
    const radius = Math.max(0.12, Math.hypot(span.x, span.y, span.z) * 0.5);

    const dist = radius * (isBatchOp ? 2.15 : 2.38);
    // Góc phối cảnh 3/4 nhìn rõ mặt trước & mặt trên thiết bị
    const az = isBatchOp ? 0.34 : 0.72;
    const el = isBatchOp ? 0.34 : 0.54;
    this._cam.position.set(
      center.x + dist * Math.sin(az) * Math.cos(el),
      center.y + dist * Math.sin(el) + radius * 0.08,
      center.z + dist * Math.cos(az) * Math.cos(el)
    );
    this._cam.near = Math.max(0.01, radius * 0.04);
    this._cam.far = Math.max(30, radius * 24);
    this._cam.updateProjectionMatrix();
    this._cam.lookAt(center);

    this._renderer.setClearColor(0x000000, 0);
    this._renderer.render(this._scene, this._cam);
    let dataUrl = '';
    if (this._webpSupported !== false) {
      dataUrl = this._renderer.domElement.toDataURL('image/webp', 0.84);
      if (this._webpSupported === null) {
        this._webpSupported = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/webp');
      }
    }
    if (!this._webpSupported) {
      dataUrl = this._renderer.domElement.toDataURL('image/png');
    }

    this._scene.remove(holder);
    // Giải phóng ngay các Geometry/Material/Texture tạm không nằm trong bộ đệm dùng chung (_sharedCached)
    const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
    const disposedTexs = new Set();
    holder.traverse((node) => {
      if (node.geometry && !node.geometry.userData?._sharedCached) {
        node.geometry.dispose?.();
      }
      const mats = Array.isArray(node.material) ? node.material : (node.material ? [node.material] : []);
      for (const m of mats) {
        if (m && !m.userData?._sharedCached) {
          for (const tk of texKeys) {
            const tx = m[tk];
            if (tx && !disposedTexs.has(tx) && !tx.userData?._sharedCached) {
              disposedTexs.add(tx);
              tx.dispose?.();
            }
          }
          m.dispose?.();
        }
      }
    });
    return dataUrl;
  }

  _renderJob(job) {
    const { key, tpl, THREE, modelCache } = job;
    const requeueOnReady = () => {
      this._cache.delete(key);
      if (tpl && tpl.isBatchOp) tpl.thumbUrl = null;
      if (!this._queuedKeys.has(key) && this._pendingTargets.has(key)) {
        this._queuedKeys.add(key);
        this._queue.push({ key, tpl, THREE, modelCache });
        this._scheduleFlush();
      }
    };

    const built = this._buildObjectForTpl(THREE, tpl, modelCache, requeueOnReady);
    if (!built?.object) return; // Đang chờ .glb tải xong -> callback requeueOnReady sẽ render ngay sau đó

    try {
      const dataUrl = this._renderObjectToDataUrl(THREE, built.object, Boolean(tpl.isBatchOp));
      if (!dataUrl) return;
      if (built.isFinal) {
        this._notifyReady(key, dataUrl, tpl);
      } else {
        // Ảnh tạm (3 nhân vật stylized trong lúc chờ OPR_OPERATOR_01.glb tải xong) — KHÔNG xóa pendingTargets
        const targets = this._pendingTargets.get(key);
        if (targets) {
          for (const { imgEl, fallbackEl } of targets) {
            if (imgEl && imgEl.isConnected) this._applyToEl(imgEl, fallbackEl, dataUrl);
          }
        }
      }
    } catch (_) {
      // Bỏ qua an toàn trên môi trường không hỗ trợ WebGL offscreen
    }
  }
}

export const studioThumbRenderer = new StudioThumbRenderer();
