// ==========================================================================
// Bộ Đệm Model 3D Thư Viện & Asset Contract (.glb)
// Tải 1 lần duy nhất, chia sẻ BufferGeometry cho i5 + thu thập movable_nodes
// ==========================================================================

import { resolveGlbUrl, ensureGlbBlobUrlIdb } from '../io/idbAssetStore.js';

const IDB_GLB_PREFIX = 'idb://glb/';

function _normalizeModelInputUrl(url) {
  if (typeof url !== 'string') return url;
  const trimmed = url.trim();
  if (trimmed.startsWith(`./${IDB_GLB_PREFIX}`)) {
    return trimmed.slice(2);
  }
  return trimmed;
}

export class LibraryModelCache {
  constructor() {
    this.entries = new Map(); // cacheKey -> { status: 'loading'|'ready'|'error', proto, baseSize, waiters: Set }
    this._loaderPromise = null;
  }

  async _getLoader() {
    if (!this._loaderPromise) {
      this._loaderPromise = import('../lib/GLTFLoader.js').then(m => new m.GLTFLoader());
    }
    return this._loaderPromise;
  }

  _startLoadUrl(THREE, cacheKey, url, normalizeOrigin = true) {
    const rec = { status: 'loading', proto: null, baseSize: null, waiters: new Set() };
    this.entries.set(cacheKey, rec);

    const normalizedUrl = _normalizeModelInputUrl(url);
    const isIdbUrl = typeof normalizedUrl === 'string' && normalizedUrl.startsWith(IDB_GLB_PREFIX);

    Promise.resolve()
      .then(async () => {
        let loadUrl = resolveGlbUrl(normalizedUrl);
        if (isIdbUrl && !loadUrl) {
          loadUrl = await ensureGlbBlobUrlIdb(normalizedUrl.slice(IDB_GLB_PREFIX.length));
        }
        if (!loadUrl) {
          throw new Error(`Missing GLB URL for ${String(normalizedUrl || cacheKey)}`);
        }
        const loader = await this._getLoader();
        return await new Promise((resolve, reject) => loader.load(loadUrl, resolve, undefined, reject));
      })
      .then(gltf => {
        const scene = gltf.scene || gltf.scenes?.[0];
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene);
        const sz = new THREE.Vector3();
        box.getSize(sz);

        const center = new THREE.Vector3();
        box.getCenter(center);
        // Chỉ dịch gốc khi mô hình chưa chuẩn hóa Bottom-Center (lệch > 5mm)
        if (normalizeOrigin || Math.abs(box.min.y) > 0.005 || Math.abs(center.x) > 0.03 || Math.abs(center.z) > 0.03) {
          scene.position.x -= center.x;
          scene.position.z -= center.z;
          scene.position.y -= box.min.y;
        }

        const holder = new THREE.Group();
        holder.add(scene);
        // Đánh dấu mọi Geometry/Material/Texture trong prototype GLB là tài nguyên dùng chung (không dispose khi rebuildScene!)
        holder.traverse(obj => {
          if (obj.geometry) {
            obj.geometry.userData = obj.geometry.userData || {};
            obj.geometry.userData._sharedCached = true;
          }
          const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
          for (const m of mats) {
            if (!m) continue;
            m.userData = m.userData || {};
            m.userData._sharedCached = true;
            for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap']) {
              if (m[tk]) {
                m[tk].userData = m[tk].userData || {};
                m[tk].userData._sharedCached = true;
              }
            }
          }
        });
        rec.proto = holder;
        rec.baseSize = {
          x: Math.max(1e-4, sz.x),
          y: Math.max(1e-4, sz.y),
          z: Math.max(1e-4, sz.z)
        };
        rec.status = 'ready';
        for (const fn of rec.waiters) fn();
        rec.waiters.clear();
      })
      .catch(() => {
        rec.status = 'error';
        rec.waiters.clear();
      });

    return rec;
  }

  /**
   * Nạp trực tiếp từ URL .glb (cho Asset Contract JSON chuẩn SI) và trả về { object, movableNodes }
   */
  instantiateFromUrl(THREE, cacheKey, url, targetSizeM, partId, isSelected, pickablesOut, onReady, movableNames = []) {
    const normalizedUrl = _normalizeModelInputUrl(url);
    let rec = this.entries.get(cacheKey);
    if (rec && rec.status === 'error' && typeof normalizedUrl === 'string' && normalizedUrl.startsWith(IDB_GLB_PREFIX) && resolveGlbUrl(normalizedUrl)) {
      rec = null;
    }
    if (!rec) rec = this._startLoadUrl(THREE, cacheKey, normalizedUrl, false);

    if (rec.status === 'loading') {
      if (onReady) rec.waiters.add(onReady);
      return null;
    }
    if (rec.status !== 'ready' || !rec.proto) return null;

    const inst = rec.proto.clone(true);
    const sx = targetSizeM.x || rec.baseSize.x;
    const sy = targetSizeM.y || rec.baseSize.y;
    const sz = targetSizeM.z || rec.baseSize.z;

    inst.scale.set(
      sx / rec.baseSize.x,
      sy / rec.baseSize.y,
      sz / rec.baseSize.z
    );

    const movableNodes = {};
    const wanted = new Set(movableNames || []);

    const MOVABLE_KNOWN = new Set([
      'fork_carriage', 'lifter_platform', 'stopper_pin', 'roller_group', 'door_panel',
      'op_torso', 'op_head', 'op_arm_left', 'op_arm_right', 'op_leg_left', 'op_leg_right',
      'lane_y1', 'lane_y2', 'lane_y_center', 'gantry_x_head',
      'cooling_fan_1', 'cooling_fan_2', 'cooling_fan_3', 'cooling_fan_4',
      'static_demo_jigs', 'end_sensor_led', 'andon_green', 'andon_amber', 'andon_red'
    ]);

    inst.traverse(obj => {
      if (obj.name && (wanted.has(obj.name) || MOVABLE_KNOWN.has(obj.name))) {
        movableNodes[obj.name] = obj;
        if (!obj.userData._basePos) {
          obj.userData._basePos = { x: obj.position.x, y: obj.position.y, z: obj.position.z };
          obj.userData._baseRot = { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z };
          if (obj.quaternion) obj.userData._baseQuat = obj.quaternion.clone();
        }
        if (obj.name === 'andon_green' || obj.name === 'andon_amber' || obj.name === 'andon_red') {
          const targetName = obj.name;
          obj.traverse(sub => {
            if (sub.isMesh && sub.material) {
              if (Array.isArray(sub.material)) {
                sub.material = sub.material.map(m => {
                  if (!m) return m;
                  const c = m.clone();
                  c.userData = { ...(c.userData || {}), _sharedCached: false };
                  return c;
                });
              } else {
                sub.material = sub.material.clone();
                sub.material.userData = { ...(sub.material.userData || {}), _sharedCached: false };
              }
              sub.name = targetName;
              if (!movableNodes.andonNodes) movableNodes.andonNodes = [];
              movableNodes.andonNodes.push(sub);
            }
          });
        } else if (obj.name === 'end_sensor_led') {
          obj.traverse(sub => {
            if (sub.isMesh && sub.material) {
              if (Array.isArray(sub.material)) {
                sub.material = sub.material.map(m => {
                  if (!m) return m;
                  const c = m.clone();
                  c.userData = { ...(c.userData || {}), _sharedCached: false };
                  return c;
                });
              } else {
                sub.material = sub.material.clone();
                sub.material.userData = { ...(sub.material.userData || {}), _sharedCached: false };
              }
              movableNodes.end_sensor_led = sub;
            }
          });
        }
      }
      if (obj.isMesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        let isGlass = false;
        let isEmissiveOnly = false;
        for (const m of mats) {
          if (!m) continue;
          if (m.transparent && (m.opacity ?? 1) < 0.72) isGlass = true;
          if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.35 && (m.metalness ?? 0) < 0.2) {
            isEmissiveOnly = true;
          }
          if ('envMapIntensity' in m) {
            const isReflective = isGlass || (m.metalness ?? 0) >= 0.45;
            m.envMapIntensity = isReflective ? 0.82 : 0.44;
          }
        }
        // Cắt đổ bóng cho các chi tiết nhỏ < 0.24m (bản lề, khe gió, nút bấm, ốc, bo mạch trong buồng kín) -> giảm 65-75% tải ShadowMap!
        let isTinyDetail = false;
        if (obj.geometry) {
          if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
          const bb = obj.geometry.boundingBox;
          if (bb) {
            const dx = (bb.max.x - bb.min.x) * Math.abs(sx / rec.baseSize.x);
            const dy = (bb.max.y - bb.min.y) * Math.abs(sy / rec.baseSize.y);
            const dz = (bb.max.z - bb.min.z) * Math.abs(sz / rec.baseSize.z);
            const diag = Math.hypot(dx, dy, dz);
            if (diag < 0.24) isTinyDetail = true;
          }
        }
        obj.castShadow = !isGlass && !isEmissiveOnly && !isTinyDetail;
        obj.receiveShadow = !isEmissiveOnly;
        obj.userData.partId = partId;
        if (pickablesOut) pickablesOut.push(obj);
      }
    });

    if (isSelected) {
      const tmpBoxGeo = new THREE.BoxGeometry(sx + 0.04, sy + 0.04, sz + 0.04);
      const boxGeo = new THREE.EdgesGeometry(tmpBoxGeo);
      tmpBoxGeo.dispose();
      const wire = new THREE.LineSegments(boxGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
      wire.position.set(0, sy * 0.5, 0);
      const wrap = new THREE.Group();
      wrap.add(inst);
      wrap.add(wire);
      return { object: wrap, movableNodes };
    }

    return { object: inst, movableNodes };
  }

  /**
   * Tương thích ngược cho thư viện parts/ cũ và URI IndexedDB idb://glb/<partId>
   */
  instantiate(THREE, def, part, isSelected, pickablesOut, onReady) {
    if (!def) return null;
    const rawGlbUrl = typeof def.glbUrl === 'string' ? def.glbUrl.trim() : '';
    const rawModel = typeof def.model === 'string' ? def.model.trim() : '';
    let url = '';
    if (rawGlbUrl.startsWith(IDB_GLB_PREFIX)) {
      url = rawGlbUrl;
    } else if (rawModel.startsWith(IDB_GLB_PREFIX)) {
      url = rawModel;
    } else if (/^(?:idb:\/\/|blob:|data:|https?:\/\/|\/|\.\/)/i.test(rawModel)) {
      url = rawModel;
    } else if (rawGlbUrl) {
      url = rawGlbUrl;
    } else if (rawModel) {
      const base = typeof def.base === 'string' ? def.base : '';
      url = `${base}${rawModel}`;
    }
    if (!url) return null;

    const res = this.instantiateFromUrl(
      THREE,
      def.id || url,
      url,
      { x: part.l * 0.001, y: part.h * 0.001, z: part.w * 0.001 },
      part.id,
      isSelected,
      pickablesOut,
      onReady,
      part.movableNodes || []
    );
    return res ? res.object : null;
  }
}
