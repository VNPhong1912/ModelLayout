// ==========================================================================
// Bộ Đệm Model 3D Thư Viện & Asset Contract (.glb)
// Tải 1 lần duy nhất, chia sẻ BufferGeometry cho i5 + thu thập movable_nodes
// ==========================================================================

import { resolveGlbUrl, ensureGlbBlobUrlIdb } from '../io/idbAssetStore.js';
import { mergeGeometries, deinterleaveGeometry } from '../lib/BufferGeometryUtils.js';
import { getStudioPbrTextures } from './pbrStudioTextures.js';

const IDB_GLB_PREFIX = 'idb://glb/';

const MOVABLE_SCOPE_NAMES = new Set([
  'fork_carriage', 'lifter_platform', 'stopper_pin', 'roller_group', 'door_panel',
  'lid_pivot', 'press_head', 'door_left', 'door_right', 'status_led',
  'op_torso', 'op_head', 'op_arm_left', 'op_arm_right', 'op_leg_left', 'op_leg_right',
  'lane_y1', 'lane_y2', 'lane_y_center', 'gantry_x_head',
  'elevator_cabin', 'elevator_gate_front', 'elevator_gate_back',
  'cooling_fan_1', 'cooling_fan_2', 'cooling_fan_3', 'cooling_fan_4',
  'static_demo_jigs', 'end_sensor_led', 'andon_green', 'andon_amber', 'andon_red'
]);

const NO_MERGE_EXACT_NAMES = new Set([
  'andon_green', 'andon_amber', 'andon_red',
  'end_sensor_led', 'status_led', 'static_demo_jigs'
]);

const _sharedVColMatCache = new WeakMap();

function _getSharedVertexColorMaterial(THREE, kind, side = 0) {
  let byKey = _sharedVColMatCache.get(THREE);
  if (!byKey) {
    byKey = new Map();
    _sharedVColMatCache.set(THREE, byKey);
  }
  const pbr = getStudioPbrTextures(THREE) || {};
  const hasMaps = kind === 'metal'
    ? Boolean(pbr.brushedRoughMap || pbr.brushedBumpMap)
    : (kind === 'enamel' ? Boolean(pbr.powderRoughMap || pbr.powderBumpMap) : false);
  const key = `${kind}|${side}|${hasMaps ? 1 : 0}`;
  let mat = byKey.get(key);
  if (!mat) {
    if (kind === 'emissive') {
      mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        side
      });
      mat.userData = { ...(mat.userData || {}), _sharedCached: true, _globalSharedVCol: true, _isEmissiveVCol: true };
    } else if (kind === 'metal') {
      const opts = {
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.25,
        metalness: 0.86,
        envMapIntensity: 1.24,
        side
      };
      if (pbr.brushedRoughMap) opts.roughnessMap = pbr.brushedRoughMap;
      if (pbr.brushedBumpMap) {
        opts.bumpMap = pbr.brushedBumpMap;
        opts.bumpScale = 0.0028;
      }
      mat = new THREE.MeshStandardMaterial(opts);
      mat.userData = { ...(mat.userData || {}), _sharedCached: true, _globalSharedVCol: true };
    } else if (kind === 'enamel') {
      const opts = {
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.40,
        metalness: 0.14,
        envMapIntensity: 0.94,
        side
      };
      if (pbr.powderRoughMap) opts.roughnessMap = pbr.powderRoughMap;
      if (pbr.powderBumpMap) {
        opts.bumpMap = pbr.powderBumpMap;
        opts.bumpScale = 0.0022;
      }
      const EnamelCtor = typeof THREE.MeshPhysicalMaterial === 'function'
        ? THREE.MeshPhysicalMaterial
        : THREE.MeshStandardMaterial;
      if (EnamelCtor === THREE.MeshPhysicalMaterial) {
        opts.clearcoat = 0.36;
        opts.clearcoatRoughness = 0.24;
      }
      mat = new EnamelCtor(opts);
      mat.userData = { ...(mat.userData || {}), _sharedCached: true, _globalSharedVCol: true };
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.80,
        metalness: 0.05,
        envMapIntensity: 0.36,
        side
      });
      mat.userData = { ...(mat.userData || {}), _sharedCached: true, _globalSharedVCol: true };
    }
    byKey.set(key, mat);
  }
  return mat;
}

function _isOperatorBlueEsdCoat(obj, m, isOperatorAsset) {
  if (!isOperatorAsset || !m?.color?.getHSL) return false;
  const nm = String(obj?.name || '');
  if (nm && !/(?:smock|coat|jacket|torso|sleeve|cap|hat)/i.test(nm)) {
    return false;
  }
  const hsl = { h: 0, s: 0, l: 0 };
  m.color.getHSL(hsl);
  return hsl.h >= 0.50 && hsl.h <= 0.67 && hsl.s >= 0.25 && hsl.l >= 0.30 && hsl.l <= 0.78;
}

function _isEligibleVertexColorStandardMat(obj, m, isOperatorAsset) {
  if (!m || !(m.isMeshStandardMaterial || m.type === 'MeshStandardMaterial') || m.isMeshPhysicalMaterial) {
    return false;
  }
  if (m.map || m.alphaMap || m.emissiveMap || m.aoMap) {
    return false;
  }
  if (m.transparent || (m.opacity ?? 1) < 0.98 || m.depthWrite === false) {
    return false;
  }
  const emSum = (m.emissive?.r || 0) + (m.emissive?.g || 0) + (m.emissive?.b || 0);
  if (emSum >= 0.08) {
    return false;
  }
  if (_isOperatorBlueEsdCoat(obj, m, isOperatorAsset)) {
    return false;
  }
  return true;
}

function _isEligibleEmissiveVertexColorMat(m) {
  if (!m || !(m.isMeshStandardMaterial || m.type === 'MeshStandardMaterial') || m.isMeshPhysicalMaterial) {
    return false;
  }
  if (m.map || m.alphaMap || m.emissiveMap || m.aoMap) {
    return false;
  }
  if (m.transparent || (m.opacity ?? 1) < 0.98 || m.depthWrite === false) {
    return false;
  }
  const emSum = (m.emissive?.r || 0) + (m.emissive?.g || 0) + (m.emissive?.b || 0);
  return emSum >= 0.08;
}

function _isNoMergeNodeName(name) {
  if (!name) return false;
  return NO_MERGE_EXACT_NAMES.has(name) || name.startsWith('cooling_fan_');
}

function _flipNonIndexedWinding(geo) {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  const vCount = pos.count;
  for (const attr of Object.values(geo.attributes)) {
    if (!attr || !attr.itemSize) continue;
    const itemSize = attr.itemSize;
    for (let v = 0; v + 2 < vCount; v += 3) {
      for (let c = 0; c < itemSize; c++) {
        const b = attr.getComponent(v + 1, c);
        const d = attr.getComponent(v + 2, c);
        attr.setComponent(v + 1, c, d);
        attr.setComponent(v + 2, c, b);
      }
    }
    attr.needsUpdate = true;
  }
}

function _ensureTriplanarUvFloat32(THREE, g, scale = 1.6) {
  const pos = g.getAttribute('position');
  if (!pos) return;
  const vCount = pos.count;
  const existing = g.getAttribute('uv');
  if (existing && existing.count === vCount && existing.itemSize === 2) {
    if (!existing.normalized && existing.array instanceof Float32Array) {
      return;
    }
    const copyArr = new Float32Array(vCount * 2);
    for (let vi = 0; vi < vCount; vi++) {
      copyArr[vi * 2] = existing.getX(vi);
      copyArr[vi * 2 + 1] = existing.getY(vi);
    }
    g.setAttribute('uv', new THREE.Float32BufferAttribute(copyArr, 2));
    return;
  }
  const nrm = g.getAttribute('normal');
  const uvArr = new Float32Array(vCount * 2);
  for (let vi = 0; vi < vCount; vi++) {
    const px = pos.getX(vi);
    const py = pos.getY(vi);
    const pz = pos.getZ(vi);
    const ax = nrm ? Math.abs(nrm.getX(vi)) : 0;
    const ay = nrm ? Math.abs(nrm.getY(vi)) : 1;
    const az = nrm ? Math.abs(nrm.getZ(vi)) : 0;
    if (ax >= ay && ax >= az) {
      uvArr[vi * 2] = pz * scale;
      uvArr[vi * 2 + 1] = py * scale;
    } else if (ay >= ax && ay >= az) {
      uvArr[vi * 2] = px * scale;
      uvArr[vi * 2 + 1] = pz * scale;
    } else {
      uvArr[vi * 2] = px * scale;
      uvArr[vi * 2 + 1] = py * scale;
    }
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
}

function _optimizeGlbPrototype(THREE, holder, cacheKey = '') {
  const isOperatorAsset = /OPR_/i.test(String(cacheKey || '')) || Boolean(holder.getObjectByName?.('op_torso'));

  // 1. Tinh chỉnh kính trong suốt & khử trùng lặp Material PBR đồng nhất (gồm cả Material dùng chung Texture theo tham chiếu)
  const matBySig = new Map();
  const replacedMats = new Set();
  const texIds = new Map();
  let nextTexId = 1;
  const getTexId = (t) => {
    if (!t) return 0;
    let id = texIds.get(t);
    if (!id) {
      id = nextTexId++;
      texIds.set(t, id);
    }
    return id;
  };
  const polishGlassMat = (m) => {
    if (!m || m.userData?._globalSharedVCol) return;
    if (!(m.isMeshStandardMaterial || m.type === 'MeshStandardMaterial' || m.isMeshPhysicalMaterial)) return;
    if (!m.transparent || (m.opacity ?? 1) >= 0.95) return;
    const emSum = (m.emissive?.r || 0) + (m.emissive?.g || 0) + (m.emissive?.b || 0);
    if (emSum >= 0.08 || m.emissiveMap) return;
    if ('envMapIntensity' in m) m.envMapIntensity = Math.max(m.envMapIntensity || 0, 1.65);
    if ('roughness' in m) m.roughness = Math.min(m.roughness ?? 0.12, 0.09);
    if ('metalness' in m) m.metalness = Math.max(m.metalness ?? 0, 0.10);
    m.userData = { ...(m.userData || {}), _polishedGlass: true };
  };

  holder.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      for (const sm of obj.material) polishGlassMat(sm);
      return;
    }
    const m = obj.material;
    polishGlassMat(m);
    const texSig = `${getTexId(m.map)}:${getTexId(m.normalMap)}:${getTexId(m.roughnessMap)}:${getTexId(m.metalnessMap)}:${getTexId(m.bumpMap)}:${getTexId(m.alphaMap)}:${getTexId(m.emissiveMap)}:${getTexId(m.aoMap)}`;
    const nScaleSig = m.normalScale ? `${Number(m.normalScale.x ?? 1).toFixed(3)},${Number(m.normalScale.y ?? 1).toFixed(3)}` : '1,1';
    const ccSig = m.isMeshPhysicalMaterial
      ? `${Number(m.clearcoat ?? 0).toFixed(3)}:${Number(m.clearcoatRoughness ?? 0).toFixed(3)}:${Number(m.transmission ?? 0).toFixed(3)}`
      : '0';
    const sig = `${m.type}|${m.color?.getHexString?.() || ''}|${Number(m.roughness ?? 0.5).toFixed(3)}|${Number(m.metalness ?? 0).toFixed(3)}|${Number(m.opacity ?? 1).toFixed(3)}|${m.transparent ? 1 : 0}|${m.emissive?.getHexString?.() || '000000'}|${Number(m.emissiveIntensity ?? 1).toFixed(3)}|${m.side ?? 0}|${m.flatShading ? 1 : 0}|${m.vertexColors ? 1 : 0}|${m.depthWrite === false ? 0 : 1}|${Number(m.alphaTest ?? 0).toFixed(3)}|${Number(m.bumpScale ?? 1).toFixed(4)}|${Number(m.aoMapIntensity ?? 1).toFixed(3)}|${Number(m.envMapIntensity ?? 1).toFixed(3)}|${nScaleSig}|${ccSig}|${texSig}`;
    const existing = matBySig.get(sig);
    if (existing) {
      if (existing !== m) {
        replacedMats.add(m);
        obj.material = existing;
      }
    } else {
      matBySig.set(sig, m);
    }
  });

  // 2. Gộp các Mesh tĩnh cùng phạm vi chuyển động (scopeAnchor):
  //    - Các MeshStandardMaterial đặc, không Texture, không phát sáng (trừ áo ESD xanh của OP) -> gộp vào 3 nhóm vertexColors (metal / enamel / matte; riêng OP giữ thuần matte)
  //    - Các Mesh còn lại -> gộp theo đúng Material và chữ ký thuộc tính (uv/color)
  holder.updateMatrixWorld(true);
  const bucketsByAnchor = new Map();
  const totalVColCounts = new Map();
  const matIds = new Map();
  let nextMatId = 1;

  holder.traverse(obj => {
    if (!obj.isMesh || !obj.geometry || !obj.material || Array.isArray(obj.material)) return;
    if (obj.isSkinnedMesh || obj.isInstancedMesh || obj.visible === false) return;
    if (obj.morphTargetInfluences?.length) return;
    const morphKeys = obj.geometry.morphAttributes ? Object.keys(obj.geometry.morphAttributes) : [];
    if (morphKeys.some(k => obj.geometry.morphAttributes[k]?.length > 0)) return;
    if (obj.name && (MOVABLE_SCOPE_NAMES.has(obj.name) || _isNoMergeNodeName(obj.name))) return;

    const posAttr = obj.geometry.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    let scopeAnchor = null;
    let blocked = false;
    let cur = obj.parent;
    while (cur) {
      if (cur.visible === false || _isNoMergeNodeName(cur.name)) {
        blocked = true;
        break;
      }
      if (!scopeAnchor && cur.name && MOVABLE_SCOPE_NAMES.has(cur.name)) {
        scopeAnchor = cur;
      }
      if (cur === holder) break;
      cur = cur.parent;
    }
    if (blocked) return;
    if (!scopeAnchor) scopeAnchor = holder;

    let anchorBuckets = bucketsByAnchor.get(scopeAnchor);
    if (!anchorBuckets) {
      anchorBuckets = new Map();
      bucketsByAnchor.set(scopeAnchor, anchorBuckets);
    }

    const m = obj.material;
    if (_isEligibleVertexColorStandardMat(obj, m, isOperatorAsset)) {
      const metalness = Number(m.metalness ?? 0);
      const roughness = Number(m.roughness ?? 0.5);
      let vColKind;
      if (isOperatorAsset) {
        vColKind = 'matte';
      } else if (metalness >= 0.45) {
        vColKind = 'metal';
      } else if (roughness <= 0.42) {
        vColKind = 'enamel';
      } else {
        vColKind = 'matte';
      }
      const side = m.side ?? 0;
      const needsUv = vColKind === 'metal' || vColKind === 'enamel';
      const bucketKey = `vcol|${vColKind}|${side}`;
      totalVColCounts.set(bucketKey, (totalVColCounts.get(bucketKey) || 0) + 1);
      let bucket = anchorBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          isVertexColor: true,
          vColKind,
          vColKey: bucketKey,
          material: _getSharedVertexColorMaterial(THREE, vColKind, side),
          hasUv: needsUv,
          hasCol: true,
          meshes: []
        };
        anchorBuckets.set(bucketKey, bucket);
      }
      bucket.meshes.push(obj);
      return;
    }

    if (scopeAnchor === holder && _isEligibleEmissiveVertexColorMat(m)) {
      const side = m.side ?? 0;
      const bucketKey = `vcol|emissive|${side}`;
      totalVColCounts.set(bucketKey, (totalVColCounts.get(bucketKey) || 0) + 1);
      let bucket = anchorBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          isVertexColor: true,
          vColKind: 'emissive',
          vColKey: bucketKey,
          material: _getSharedVertexColorMaterial(THREE, 'emissive', side),
          hasUv: false,
          hasCol: true,
          meshes: []
        };
        anchorBuckets.set(bucketKey, bucket);
      }
      bucket.meshes.push(obj);
      return;
    }

    const uvAttr = obj.geometry.getAttribute('uv');
    const colAttr = obj.geometry.getAttribute('color');
    const uvArrName = uvAttr ? (uvAttr.data?.array?.constructor?.name || uvAttr.array?.constructor?.name || 'F32') : '';
    const colArrName = colAttr ? (colAttr.data?.array?.constructor?.name || colAttr.array?.constructor?.name || 'F32') : '';
    const attrSig = `uv:${uvAttr ? `${uvAttr.itemSize}:${uvAttr.normalized ? 1 : 0}:${uvArrName}` : '0'}|col:${colAttr ? `${colAttr.itemSize}:${colAttr.normalized ? 1 : 0}:${colArrName}` : '0'}`;

    let mId = matIds.get(m);
    if (!mId) {
      mId = nextMatId++;
      matIds.set(m, mId);
    }
    const bucketKey = `mat|${mId}|${attrSig}`;
    let bucket = anchorBuckets.get(bucketKey);
    if (!bucket) {
      bucket = { isVertexColor: false, material: m, hasUv: Boolean(uvAttr), hasCol: Boolean(colAttr), meshes: [] };
      anchorBuckets.set(bucketKey, bucket);
    }
    bucket.meshes.push(obj);
  });

  const removedGeos = new Set();
  const relMat = new THREE.Matrix4();

  for (const [scopeAnchor, anchorBuckets] of bucketsByAnchor.entries()) {
    const invAnchor = scopeAnchor.matrixWorld.clone().invert();
    for (const bucket of anchorBuckets.values()) {
      const minMeshes = bucket.isVertexColor
        ? (bucket.vColKind === 'emissive' || bucket.vColKind === 'metal' || bucket.vColKind === 'enamel' || (totalVColCounts.get(bucket.vColKey) || 0) >= 2 ? 1 : 2)
        : 2;
      if (bucket.meshes.length < minMeshes) continue;
      const geos = [];
      let failed = false;
      for (const srcMesh of bucket.meshes) {
        let srcGeo = srcMesh.geometry;
        let deinterleavedClone = null;
        if (Object.values(srcGeo.attributes).some(a => a?.isInterleavedBufferAttribute)) {
          deinterleavedClone = srcGeo.clone();
          deinterleaveGeometry(deinterleavedClone);
          srcGeo = deinterleavedClone;
        }
        const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
        if (deinterleavedClone && deinterleavedClone !== g) deinterleavedClone.dispose();

        if (bucket.isVertexColor && srcMesh.material?.flatShading) {
          g.deleteAttribute('normal');
        }
        if (!g.getAttribute('normal')) g.computeVertexNormals();

        if (bucket.isVertexColor) {
          const pos = g.getAttribute('position');
          const vCount = pos ? pos.count : 0;
          const srcMat = srcMesh.material;
          const cr = srcMat?.color ? srcMat.color.r : 1;
          const cg = srcMat?.color ? srcMat.color.g : 1;
          const cb = srcMat?.color ? srcMat.color.b : 1;
          let br = cr;
          let bg = cg;
          let bb = cb;
          if (bucket.vColKind === 'emissive') {
            const er = srcMat?.emissive ? srcMat.emissive.r : 0;
            const eg = srcMat?.emissive ? srcMat.emissive.g : 0;
            const eb = srcMat?.emissive ? srcMat.emissive.b : 0;
            const ei = Number(srcMat?.emissiveIntensity ?? 1);
            br = Math.min(1, cr + er * ei);
            bg = Math.min(1, cg + eg * ei);
            bb = Math.min(1, cb + eb * ei);
          }
          const oldCol = g.getAttribute('color');
          const colArr = new Float32Array(vCount * 3);
          if (oldCol && oldCol.count === vCount) {
            for (let vi = 0; vi < vCount; vi++) {
              colArr[vi * 3] = Math.min(1, oldCol.getX(vi) * br);
              colArr[vi * 3 + 1] = Math.min(1, oldCol.getY(vi) * bg);
              colArr[vi * 3 + 2] = Math.min(1, oldCol.getZ(vi) * bb);
            }
          } else {
            for (let vi = 0; vi < vCount; vi++) {
              colArr[vi * 3] = br;
              colArr[vi * 3 + 1] = bg;
              colArr[vi * 3 + 2] = bb;
            }
          }
          g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
          const keepUv = bucket.vColKind === 'metal' || bucket.vColKind === 'enamel';
          for (const attrName of Object.keys(g.attributes)) {
            if (attrName === 'position' || attrName === 'normal' || attrName === 'color') continue;
            if (attrName === 'uv' && keepUv) continue;
            g.deleteAttribute(attrName);
          }
        } else {
          for (const attrName of Object.keys(g.attributes)) {
            if (attrName === 'position' || attrName === 'normal') continue;
            if (attrName === 'uv' && bucket.hasUv) continue;
            if (attrName === 'color' && bucket.hasCol) continue;
            g.deleteAttribute(attrName);
          }
        }

        if (g.morphAttributes) {
          for (const mk of Object.keys(g.morphAttributes)) delete g.morphAttributes[mk];
        }
        relMat.multiplyMatrices(invAnchor, srcMesh.matrixWorld);
        g.applyMatrix4(relMat);
        if (relMat.determinant() < 0) _flipNonIndexedWinding(g);
        if (bucket.isVertexColor && (bucket.vColKind === 'metal' || bucket.vColKind === 'enamel')) {
          _ensureTriplanarUvFloat32(THREE, g, 1.6);
        }
        if (!g.getAttribute('position') || !g.getAttribute('normal')) {
          failed = true;
        }
        geos.push(g);
      }

      const merged = !failed
        ? (geos.length === 1 ? geos[0] : (geos.length >= 2 ? mergeGeometries(geos, false) : null))
        : null;
      for (const g of geos) {
        if (g !== merged) g.dispose();
      }
      if (!merged) continue;

      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      merged.userData = { _sharedCached: true };
      const mergedMesh = new THREE.Mesh(merged, bucket.material);
      if (bucket.vColKind === 'emissive') {
        mergedMesh.castShadow = false;
        mergedMesh.receiveShadow = false;
      }
      scopeAnchor.add(mergedMesh);

      for (const srcMesh of bucket.meshes) {
        if (srcMesh.geometry) removedGeos.add(srcMesh.geometry);
        if (srcMesh.material && !Array.isArray(srcMesh.material)) replacedMats.add(srcMesh.material);
        srcMesh.parent?.remove(srcMesh);
      }
    }
  }

  // Dọn các Group trung gian rỗng không tên (bảo toàn mọi node có tên trong MOVABLE_SCOPE_NAMES)
  const pruneEmptyGroups = (node) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      pruneEmptyGroups(node.children[i]);
    }
    if (
      node !== holder &&
      node.parent &&
      node.children.length === 0 &&
      !node.isMesh &&
      !node.isLight &&
      !node.isCamera &&
      !node.isSprite &&
      !node.name
    ) {
      node.parent.remove(node);
    }
  };
  pruneEmptyGroups(holder);

  if (removedGeos.size > 0 || replacedMats.size > 0) {
    const texSlots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
    const activeGeos = new Set();
    const activeMats = new Set();
    holder.traverse(obj => {
      if (obj.geometry) activeGeos.add(obj.geometry);
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => m && activeMats.add(m));
        else activeMats.add(obj.material);
      }
    });
    const activeTexs = new Set();
    for (const am of activeMats) {
      for (const tk of texSlots) {
        if (am[tk]) activeTexs.add(am[tk]);
      }
    }
    for (const oldGeo of removedGeos) {
      if (!activeGeos.has(oldGeo) && !oldGeo.userData?._sharedCached) oldGeo.dispose?.();
    }
    const disposedTexs = new Set();
    for (const oldMat of replacedMats) {
      if (!activeMats.has(oldMat) && !oldMat.userData?._sharedCached) {
        for (const tk of texSlots) {
          const tex = oldMat[tk];
          if (tex && !activeTexs.has(tex) && !disposedTexs.has(tex) && !tex.userData?._sharedCached) {
            disposedTexs.add(tex);
            tex.dispose?.();
          }
        }
        oldMat.dispose?.();
      }
    }
  }
}

function _normalizeModelInputUrl(url) {
  if (typeof url !== 'string') return url;
  const trimmed = url.trim();
  if (trimmed.startsWith(`./${IDB_GLB_PREFIX}`)) {
    return trimmed.slice(2);
  }
  return trimmed;
}

function _normalizeEvictPartId(rawId) {
  let s = String(rawId || '').trim();
  if (!s) return '';
  if (s.startsWith('lib:')) s = s.slice(4).trim();
  if (s.startsWith(`./${IDB_GLB_PREFIX}`)) s = s.slice(2);
  if (s.startsWith(IDB_GLB_PREFIX)) s = s.slice(IDB_GLB_PREFIX.length).trim();
  return s;
}

function _disposePrototypeScene(protoRoot) {
  if (!protoRoot || typeof protoRoot.traverse !== 'function') return;
  const texSlots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap'];
  const geos = new Set();
  const mats = new Set();
  const texs = new Set();

  protoRoot.traverse(obj => {
    if (obj.geometry) geos.add(obj.geometry);
    if (!obj.material) return;
    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of matList) {
      if (!m || m.userData?._globalSharedVCol === true) continue;
      mats.add(m);
      for (const tk of texSlots) {
        const tex = m[tk];
        if (
          tex &&
          tex.userData?._globalSharedVCol !== true &&
          tex.userData?._studioPbrShared !== true &&
          (tex.userData?._sharedCached !== true || tex.userData?._glbProtoOwned === true)
        ) {
          texs.add(tex);
        }
      }
    }
  });

  for (const g of geos) {
    if (g.userData) g.userData._sharedCached = false;
    g.dispose?.();
  }
  for (const t of texs) {
    if (t.userData) t.userData._sharedCached = false;
    t.dispose?.();
  }
  for (const m of mats) {
    if (m.userData) m.userData._sharedCached = false;
    m.dispose?.();
  }
}

const HINGE_REPIVOT_NAMES = new Set(['lid_pivot', 'door_left', 'door_right']);

// Đặt lại tâm xoay bản lề vật lý cho nắp vỏ sò (lid_pivot) và cửa đôi (door_left / door_right) khi node gốc chưa đặt tại bản lề
function _repivotHingedMovableNodes(THREE, holder) {
  if (!THREE || !holder) return;
  holder.updateMatrixWorld(true);

  const candidates = [];
  holder.traverse(node => {
    if (!node || !node.parent || !HINGE_REPIVOT_NAMES.has(node.name)) return;
    if (node.userData?._hingeRepivoted) return;
    const posSq = node.position.lengthSq();
    const isUnpivotedOrigin = posSq < 1e-6 || (Math.abs(node.position.y) < 1e-3 && posSq < 0.01);
    if (isUnpivotedOrigin) {
      candidates.push(node);
    }
  });

  for (const node of candidates) {
    if (!node.parent) continue;
    const bWorld = new THREE.Box3().setFromObject(node);
    if (bWorld.isEmpty()) continue;

    let pivotWorld;
    if (node.name === 'lid_pivot') {
      // Trong hệ tọa độ glTF Y-up xuất từ Sculta: mặt trước (+Z) chứa tay nắm & đèn LED, bản lề sau (hinge_blk) nằm tại min.z & min.y
      pivotWorld = new THREE.Vector3(
        (bWorld.min.x + bWorld.max.x) * 0.5,
        bWorld.min.y,
        bWorld.min.z
      );
    } else if (node.name === 'door_left') {
      pivotWorld = new THREE.Vector3(
        bWorld.min.x,
        (bWorld.min.y + bWorld.max.y) * 0.5,
        (bWorld.min.z + bWorld.max.z) * 0.5
      );
    } else {
      pivotWorld = new THREE.Vector3(
        bWorld.max.x,
        (bWorld.min.y + bWorld.max.y) * 0.5,
        (bWorld.min.z + bWorld.max.z) * 0.5
      );
    }

    const pivotLocal = node.worldToLocal(pivotWorld.clone());
    if (pivotLocal.lengthSq() <= 1e-6) continue;
    const parent = node.parent;
    const pivotInParent = parent.worldToLocal(pivotWorld.clone());

    if (node.isMesh) {
      const origName = node.name;
      const pivotGrp = new THREE.Group();
      pivotGrp.name = origName;
      pivotGrp.position.copy(pivotInParent);
      pivotGrp.quaternion.copy(node.quaternion);
      pivotGrp.scale.copy(node.scale);
      pivotGrp.userData = { ...(pivotGrp.userData || {}), _hingeRepivoted: true };

      parent.add(pivotGrp);
      node.name = `${origName}_mesh`;
      pivotGrp.add(node);
      node.position.copy(pivotLocal).negate();
      node.rotation.set(0, 0, 0);
      node.scale.set(1, 1, 1);
    } else {
      for (const ch of node.children) {
        ch.position.sub(pivotLocal);
      }
      node.position.copy(pivotInParent);
      node.userData = { ...(node.userData || {}), _hingeRepivoted: true };
    }
    parent.updateMatrixWorld(true);
  }
}

export class LibraryModelCache {
  constructor() {
    this.entries = new Map(); // cacheKey -> { status: 'loading'|'ready'|'error', proto, baseSize, waiters: Set }
    this._loaderPromise = null;
  }

  evictPartIds(partIds = []) {
    if (!partIds || typeof partIds[Symbol.iterator] !== 'function') return 0;
    const targets = new Set();
    for (const raw of partIds) {
      const pid = _normalizeEvictPartId(raw);
      if (pid) targets.add(pid);
    }
    if (targets.size === 0) return 0;

    let evictedCount = 0;
    for (const [key, rec] of Array.from(this.entries.entries())) {
      const normKey = _normalizeEvictPartId(key);
      if (!normKey || !targets.has(normKey)) continue;
      this.entries.delete(key);
      if (this._inflight && typeof this._inflight.delete === 'function') {
        this._inflight.delete(key);
        this._inflight.delete(normKey);
        this._inflight.delete(`${IDB_GLB_PREFIX}${normKey}`);
      }
      if (rec) {
        rec._evicted = true;
        rec.waiters?.clear?.();
        if (rec.proto) {
          _disposePrototypeScene(rec.proto);
          rec.proto = null;
        }
      }
      evictedCount++;
    }
    return evictedCount;
  }

  async _getLoader() {
    if (!this._loaderPromise) {
      this._loaderPromise = import('../lib/GLTFLoader.js').then(m => new m.GLTFLoader());
    }
    return this._loaderPromise;
  }

  optimizePrototypeScene(THREE, holder, cacheKey = '') {
    if (!THREE || !holder) return holder;
    _optimizeGlbPrototype(THREE, holder, cacheKey);
    _repivotHingedMovableNodes(THREE, holder);
    return holder;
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
        if (rec._evicted || this.entries.get(cacheKey) !== rec) {
          _disposePrototypeScene(scene);
          return;
        }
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
        this.optimizePrototypeScene(THREE, holder, cacheKey);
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
                if (!m[tk].userData._sharedCached && !m[tk].userData._studioPbrShared) {
                  m[tk].userData._glbProtoOwned = true;
                }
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

    inst.traverse(obj => {
      const isMovableSelf = Boolean(obj.name && (wanted.has(obj.name) || MOVABLE_SCOPE_NAMES.has(obj.name)));
      if (isMovableSelf) {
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
        } else if (obj.name === 'status_led') {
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
              sub.userData = { ...(sub.userData || {}) };
              const primaryMat = Array.isArray(sub.material) ? sub.material[0] : sub.material;
              if (primaryMat?.color && typeof primaryMat.color.getHex === 'function') {
                sub.userData._baseColorHex = primaryMat.color.getHex();
              }
              if (primaryMat?.emissive && typeof primaryMat.emissive.getHex === 'function') {
                sub.userData._baseEmissiveHex = primaryMat.emissive.getHex();
              }
              sub.userData._clonedLedMat = true;
              movableNodes.status_led = sub;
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
          if (
            m.isMeshBasicMaterial ||
            m.userData?._isEmissiveVCol ||
            (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.35 && (m.metalness ?? 0) < 0.2)
          ) {
            isEmissiveOnly = true;
          }
          if ('envMapIntensity' in m && !m.userData?._globalSharedVCol && !m.userData?._polishedGlass) {
            const isReflective = isGlass || (m.metalness ?? 0) >= 0.45;
            m.envMapIntensity = isReflective ? 1.12 : 0.48;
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
        if (!isMovableSelf) {
          obj.updateMatrix();
          obj.matrixAutoUpdate = false;
        }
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
