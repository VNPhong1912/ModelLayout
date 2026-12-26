// ==========================================================================
// MODULE DỤNG CỤ RỜI #01: BĂNG TẢI PVC KHUNG NHÔM ĐỊNH HÌNH 1M (CO GIÃN ĐOẠN GIỮA)
// Cấu trúc cơ khí chuẩn thực tế:
// - Đầu chủ động (Cố định tỷ lệ 1:1): Lô bọc cao su + Gối bi UCFL + Động cơ giảm tốc có cánh tản nhiệt + Hộp E-Stop
// - Đầu bị động (Cố định tỷ lệ 1:1): Lô mạ kẽm + Rãnh trượt & Vít me M12 tăng chỉnh căng băng
// - Đoạn thân giữa (Co giãn tự do theo L × W × H): Khung nhôm 40×80 có rãnh T-slot + Dải băng PVC ôm tròn 2 đầu
//   + Thanh dẫn hướng Inox hai bên + Chân khung chữ H & Bát chân cao su tăng chỉnh tự chia bước theo chiều dài!
// ==========================================================================

import { getMechanicalMaterials } from './materials.js';
import {
  normalizeAccessories,
  getConveyorSlopeMetrics,
  buildConveyorAccessories3D,
  buildConveyorAccessories2D
} from './conveyorAccessories.js';
import { mergeGeometries } from '../lib/BufferGeometryUtils.js';

const MM = 0.001;
const MAX_BELT_GEO_CACHE = 48;
const MAX_CONV_STATIC_GEO_CACHE = 96;

// Cache các BufferGeometry chi tiết cố định (bánh răng/cánh tản nhiệt/gối bi) để đặt 100 băng tải vẫn siêu nhẹ
const _geoCache = new WeakMap();
const _beltGeoCache = new WeakMap();
const _convStaticGeoCache = new WeakMap();
const _convVColMatCache = new WeakMap();
const _globalMatIdMap = new WeakMap();
let _nextGlobalMatId = 1;

function _getGlobalMatId(mat) {
  let id = _globalMatIdMap.get(mat);
  if (!id) {
    id = _nextGlobalMatId++;
    _globalMatIdMap.set(mat, id);
  }
  return id;
}

function _getSharedConvVColMat(THREE, kind) {
  let byKind = _convVColMatCache.get(THREE);
  if (!byKind) {
    byKind = new Map();
    _convVColMatCache.set(THREE, byKind);
  }
  const key = kind === 'metal' ? 'metal' : 'matte';
  let mat = byKind.get(key);
  if (!mat) {
    const isMetal = key === 'metal';
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: isMetal ? 0.32 : 0.48,
      metalness: isMetal ? 0.78 : 0.12,
      envMapIntensity: isMetal ? 0.85 : 0.46
    });
    mat.userData = { ...(mat.userData || {}), _sharedCached: true };
    byKind.set(key, mat);
  }
  return mat;
}

function _isEligibleConvVColMat(m) {
  if (!m || !(m.isMeshStandardMaterial || m.type === 'MeshStandardMaterial') || m.isMeshPhysicalMaterial) {
    return false;
  }
  if (m.map || m.normalMap || m.metalnessMap || m.alphaMap || m.emissiveMap || m.aoMap) {
    return false;
  }
  if (m.transparent || (m.opacity ?? 1) < 0.98 || m.depthWrite === false) {
    return false;
  }
  const emSum = (m.emissive?.r || 0) + (m.emissive?.g || 0) + (m.emissive?.b || 0);
  return emSum < 0.08;
}

function _getConvSigSubCache(THREE, cacheSig) {
  if (!cacheSig) return null;
  let cache = _convStaticGeoCache.get(THREE);
  if (!cache) {
    cache = new Map();
    _convStaticGeoCache.set(THREE, cache);
  }
  if (cache.has(cacheSig)) {
    const hit = cache.get(cacheSig);
    cache.delete(cacheSig);
    cache.set(cacheSig, hit);
    return hit;
  }
  while (cache.size >= MAX_CONV_STATIC_GEO_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const evictedSub = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evictedSub) {
      for (const geo of evictedSub.values()) {
        if (geo?.userData) geo.userData._sharedCached = false;
      }
    }
  }
  const sub = new Map();
  cache.set(cacheSig, sub);
  return sub;
}

export function buildConveyorStaticAccSig(part, isReturn = false) {
  const acc = normalizeAccessories(part?.accessories, isReturn);
  const slope = getConveyorSlopeMetrics(part);
  const mList = Array.isArray(acc.mountedItems) ? acc.mountedItems : [];
  let needGantry = 0;
  let esdBinL = 0;
  let esdBinR = 0;
  for (const it of mList) {
    if (!it) continue;
    if (it.kind === 'screw' || it.kind === 'esd_bin' || it.kind === 'ionizer_bar') needGantry = 1;
    if (it.kind === 'esd_bin') {
      if (it.side === 'left') esdBinL = 1;
      else esdBinR = 1;
    }
  }
  const shL = slope.isSloped ? 0 : (acc.shelf?.left ? 1 : 0);
  const shR = slope.isSloped ? 0 : (acc.shelf?.right ? 1 : 0);
  const trL = slope.isSloped ? 0 : (acc.trough?.left ? 1 : 0);
  const trR = slope.isSloped ? 0 : (acc.trough?.right ? 1 : 0);
  const slTag = slope.isSloped ? `|sl${slope.hStartMm}_${slope.hEndMm}` : '';
  return `es${acc.endSensor?.on ? 1 : 0}|g${acc.guide?.left ? 1 : 0}${acc.guide?.right ? 1 : 0}|sh${shL}${shR}:${acc.shelf?.width || 300}|tr${trL}${trR}:${acc.trough?.width || 100}|lp${acc.lamp?.on ? 1 : 0}|ad${acc.andon?.on ? 1 : 0}|cf${acc.coolingFan?.on ? 1 : 0}|sp${acc.sop?.left ? 1 : 0}${acc.sop?.right ? 1 : 0}|m${needGantry}${esdBinL}${esdBinR}${slTag}`;
}

function getSharedPartsGeo(THREE) {
  let g = _geoCache.get(THREE);
  if (g) return g;

  // Bát cao su chân đế tăng chỉnh có vát côn (Lathe / Cylinder)
  const footPad = new THREE.CylinderGeometry(0.024, 0.042, 0.018, 16);
  const threadStem = new THREE.CylinderGeometry(0.008, 0.008, 1, 10);
  const hexNut = new THREE.CylinderGeometry(0.015, 0.015, 0.012, 6);
  const boltHead = new THREE.CylinderGeometry(0.007, 0.007, 0.008, 6);
  boltHead.rotateX(Math.PI / 2);

  // Tay vặn hoa khế chỉnh thanh dẫn hướng
  const starKnob = new THREE.CylinderGeometry(0.016, 0.013, 0.014, 8);
  starKnob.rotateX(Math.PI / 2);

  // Đĩa bóng tiếp xúc sàn dưới mỗi chân đế
  const shadowDisc = new THREE.CircleGeometry(0.075, 16);
  shadowDisc.rotateX(-Math.PI / 2);

  g = {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCylX: new THREE.CylinderGeometry(0.5, 0.5, 1, 20), // Trục dọc Y mặc định, sẽ xoay theo hướng cần
    footPad,
    threadStem,
    hexNut,
    boltHead,
    starKnob,
    shadowDisc
  };
  for (const geo of Object.values(g)) {
    if (geo) {
      geo.userData = geo.userData || {};
      geo.userData._sharedCached = true;
    }
  }
  _geoCache.set(THREE, g);
  return g;
}

/**
 * Tạo Geometry dải băng tải PVC khép kín ôm vòng tròn 180° quanh 2 lô tang trống đầu-cuối
 * Không bị méo bán kính lô khi kéo dài L từ 0.5m lên 15m! (Bộ đệm LRU <= 48 mục dùng chung)
 */
function buildContinuousBeltGeometry(THREE, spanCentersM, drumRadiusM, beltWidthM, thicknessM = 0.006) {
  let cache = _beltGeoCache.get(THREE);
  if (!cache) {
    cache = new Map();
    _beltGeoCache.set(THREE, cache);
  }
  const key = `${spanCentersM.toFixed(3)}|${drumRadiusM.toFixed(4)}|${beltWidthM.toFixed(3)}|${thicknessM.toFixed(4)}`;
  if (cache.has(key)) {
    const hit = cache.get(key);
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  const halfSpan = Math.max(0.08, spanCentersM * 0.5);
  const rOut = drumRadiusM + thicknessM;
  const rIn = drumRadiusM;
  const segs = 14;

  const outerPts = [];
  // Cung phải (-90° -> +90°)
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / segs;
    outerPts.push(new THREE.Vector2(halfSpan + Math.cos(a) * rOut, Math.sin(a) * rOut));
  }
  // Cung trái (+90° -> +270°)
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / segs;
    outerPts.push(new THREE.Vector2(-halfSpan + Math.cos(a) * rOut, Math.sin(a) * rOut));
  }

  const shape = new THREE.Shape(outerPts);

  // Lỗ rỗng bên trong vòng dây băng tải
  const innerPts = [];
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / segs;
    innerPts.push(new THREE.Vector2(halfSpan + Math.cos(a) * rIn, Math.sin(a) * rIn));
  }
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / segs;
    innerPts.push(new THREE.Vector2(-halfSpan + Math.cos(a) * rIn, Math.sin(a) * rIn));
  }
  shape.holes.push(new THREE.Path(innerPts));

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: beltWidthM,
    bevelEnabled: false,
    curveSegments: 10
  });
  // Căn tâm chiều rộng dây băng về Z = 0
  geo.translate(0, 0, -beltWidthM * 0.5);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData = { ...(geo.userData || {}), _sharedCached: true };

  while (cache.size >= MAX_BELT_GEO_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted?.userData) evicted.userData._sharedCached = false;
  }
  cache.set(key, geo);
  return geo;
}

function _isPreservedConveyorNode(obj) {
  if (!obj) return false;
  if (obj.userData?.railDevice || obj.userData?.isMountedAcc) return true;
  const nm = obj.name;
  if (!nm) return false;
  return (
    nm === 'roller_group' ||
    nm === 'end_sensor_led' ||
    nm === 'end_sensor_beam' ||
    nm.startsWith('rail_dev_') ||
    nm.startsWith('andon_') ||
    nm.startsWith('pth_cooling_fan_')
  );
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

function _bakeTransformedNonIndexedGeo(THREE, srcGeo, relMat, keepUv, keepCol, bakeColor = null) {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (bakeColor) {
    const pos = g.getAttribute('position');
    const vCount = pos ? pos.count : 0;
    const cr = bakeColor.r ?? 1;
    const cg = bakeColor.g ?? 1;
    const cb = bakeColor.b ?? 1;
    const oldCol = g.getAttribute('color');
    const colArr = new Float32Array(vCount * 3);
    if (oldCol && oldCol.count === vCount) {
      for (let vi = 0; vi < vCount; vi++) {
        colArr[vi * 3] = oldCol.getX(vi) * cr;
        colArr[vi * 3 + 1] = oldCol.getY(vi) * cg;
        colArr[vi * 3 + 2] = oldCol.getZ(vi) * cb;
      }
    } else {
      for (let vi = 0; vi < vCount; vi++) {
        colArr[vi * 3] = cr;
        colArr[vi * 3 + 1] = cg;
        colArr[vi * 3 + 2] = cb;
      }
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName === 'position' || attrName === 'normal' || attrName === 'color') continue;
      g.deleteAttribute(attrName);
    }
  } else {
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName === 'position' || attrName === 'normal') continue;
      if (attrName === 'uv' && keepUv) continue;
      if (attrName === 'color' && keepCol) continue;
      g.deleteAttribute(attrName);
    }
  }
  g.applyMatrix4(relMat);
  if (relMat.determinant() < 0) _flipNonIndexedWinding(g);
  return g;
}

/**
 * Gộp toàn bộ Mesh tĩnh trên băng tải thành 1-2 nhóm vertexColors PBR (matte / metal) + chia sẻ BufferGeometry qua LRU cacheSig
 * (bảo toàn 100% node chuyển động, đèn LED, Andon, quạt PTH & phụ kiện kéo trượt).
 * Tuân thủ nghiêm ngặt Luật B: Geometry trong LRU cacheSig đặt _sharedCached = true; Geometry không cache đặt _sharedCached = false.
 */
export function mergeConveyorStaticMeshes(THREE, root, cacheSig = '') {
  if (!THREE || !root) return root;
  root.updateMatrixWorld(true);

  const sigSubCache = _getConvSigSubCache(THREE, cacheSig);
  const isSharedCache = Boolean(sigSubCache);
  const candidateDisposeGeos = new Set();
  const relMat = new THREE.Matrix4();

  // 1. Gộp các vạch chia ô trong Group 'belt_pitch_marks' thành 1 Mesh duy nhất bên trong Group này
  let pitchGrp = null;
  root.traverse(obj => {
    if (!pitchGrp && obj !== root && obj.name === 'belt_pitch_marks' && !obj.isMesh) {
      pitchGrp = obj;
    }
  });
  if (pitchGrp) {
    const pitchMeshes = pitchGrp.children.filter(
      ch => ch && ch.isMesh && ch.geometry && ch.material && !Array.isArray(ch.material) && ch.visible !== false
    );
    const hiddenPitchMeshes = pitchGrp.children.filter(ch => ch && ch.isMesh && ch.visible === false);
    for (const hm of hiddenPitchMeshes) {
      if (hm.geometry) candidateDisposeGeos.add(hm.geometry);
      pitchGrp.remove(hm);
    }
    if (pitchMeshes.length >= 2) {
      let mergedPitchGeo = sigSubCache?.get('pitch_marks') || null;
      if (!mergedPitchGeo) {
        const invPitch = pitchGrp.matrixWorld.clone().invert();
        const hasUv = pitchMeshes.every(m => Boolean(m.geometry.getAttribute('uv')));
        const hasCol = pitchMeshes.every(m => Boolean(m.geometry.getAttribute('color')));
        const pGeos = [];
        for (const pm of pitchMeshes) {
          relMat.multiplyMatrices(invPitch, pm.matrixWorld);
          pGeos.push(_bakeTransformedNonIndexedGeo(THREE, pm.geometry, relMat, hasUv, hasCol, null));
        }
        mergedPitchGeo = mergeGeometries(pGeos, false);
        for (const pg of pGeos) pg.dispose();
        if (mergedPitchGeo) {
          mergedPitchGeo.computeBoundingBox();
          mergedPitchGeo.computeBoundingSphere();
          mergedPitchGeo.userData = { _sharedCached: isSharedCache };
          if (sigSubCache) sigSubCache.set('pitch_marks', mergedPitchGeo);
        }
      }
      if (mergedPitchGeo) {
        const mergedPitchMesh = new THREE.Mesh(mergedPitchGeo, pitchMeshes[0].material);
        mergedPitchMesh.castShadow = false;
        mergedPitchMesh.receiveShadow = false;
        mergedPitchMesh.userData = { isMergedPitchMarks: true };
        for (const pm of pitchMeshes) {
          if (pm.geometry) candidateDisposeGeos.add(pm.geometry);
          pitchGrp.remove(pm);
        }
        pitchGrp.add(mergedPitchMesh);
        pitchGrp.userData = { ...(pitchGrp.userData || {}), isMergedPitchMarks: true };
      }
    } else if (pitchMeshes.length === 1) {
      pitchMeshes[0].userData = { ...(pitchMeshes[0].userData || {}), isMergedPitchMarks: true };
      pitchGrp.userData = { ...(pitchGrp.userData || {}), isMergedPitchMarks: true };
    }
  }

  // 1b. Gộp 8 chi tiết cánh + bầu quạt bên trong từng Group rotor 'pth_cooling_fan_*' thành 1 Mesh duy nhất (giữ nguyên Group quay quanh trục Y)
  const fanRotorGroups = [];
  root.traverse(obj => {
    if (obj !== root && !obj.isMesh && obj.name && obj.name.startsWith('pth_cooling_fan_')) {
      fanRotorGroups.push(obj);
    }
  });
  for (const rotorGrp of fanRotorGroups) {
    const bladeMeshes = [];
    rotorGrp.traverse(sub => {
      if (sub.isMesh && sub.geometry && sub.material && !Array.isArray(sub.material) && sub.visible !== false) {
        bladeMeshes.push(sub);
      }
    });
    if (bladeMeshes.length >= 2) {
      const firstMat = bladeMeshes[0].material;
      if (bladeMeshes.every(m => m.material === firstMat)) {
        let mergedRotorGeo = sigSubCache?.get('pth_fan_rotor') || null;
        if (!mergedRotorGeo) {
          const invRotor = rotorGrp.matrixWorld.clone().invert();
          const hasUv = bladeMeshes.every(m => Boolean(m.geometry.getAttribute('uv')));
          const hasCol = bladeMeshes.every(m => Boolean(m.geometry.getAttribute('color')));
          const rGeos = [];
          for (const bm of bladeMeshes) {
            relMat.multiplyMatrices(invRotor, bm.matrixWorld);
            rGeos.push(_bakeTransformedNonIndexedGeo(THREE, bm.geometry, relMat, hasUv, hasCol, null));
          }
          mergedRotorGeo = mergeGeometries(rGeos, false);
          for (const rg of rGeos) rg.dispose();
          if (mergedRotorGeo) {
            mergedRotorGeo.computeBoundingBox();
            mergedRotorGeo.computeBoundingSphere();
            mergedRotorGeo.userData = { _sharedCached: isSharedCache };
            if (sigSubCache) sigSubCache.set('pth_fan_rotor', mergedRotorGeo);
          }
        }
        if (mergedRotorGeo) {
          const mergedRotorMesh = new THREE.Mesh(mergedRotorGeo, firstMat);
          mergedRotorMesh.castShadow = false;
          mergedRotorMesh.receiveShadow = true;
          mergedRotorMesh.updateMatrix();
          mergedRotorMesh.matrixAutoUpdate = false;
          while (rotorGrp.children.length > 0) {
            const ch = rotorGrp.children[0];
            ch.traverse?.(s => { if (s.geometry) candidateDisposeGeos.add(s.geometry); });
            rotorGrp.remove(ch);
          }
          rotorGrp.add(mergedRotorMesh);
        }
      }
    }
  }

  // 1c. Gộp các trục/lô con bên trong Group 'roller_group' thành 1-2 Mesh vertexColors (matte / metal) tương đối theo roller_group
  let rollerGrp = null;
  root.traverse(obj => {
    if (!rollerGrp && obj !== root && !obj.isMesh && obj.name === 'roller_group') {
      rollerGrp = obj;
    }
  });
  if (rollerGrp) {
    const rollerBuckets = new Map();
    rollerGrp.traverse(sub => {
      if (!sub.isMesh || !sub.geometry || !sub.material || Array.isArray(sub.material) || sub.visible === false) return;
      const m = sub.material;
      if (!_isEligibleConvVColMat(m)) return;
      const kind = (m.metalness ?? 0) >= 0.45 ? 'metal' : 'matte';
      const rKey = `vcol|${kind}`;
      let rb = rollerBuckets.get(rKey);
      if (!rb) {
        rb = { material: _getSharedConvVColMat(THREE, kind), meshes: [] };
        rollerBuckets.set(rKey, rb);
      }
      rb.meshes.push(sub);
    });
    if (rollerBuckets.size > 0) {
      const invRoller = rollerGrp.matrixWorld.clone().invert();
      for (const [rKey, rb] of rollerBuckets.entries()) {
        if (!isSharedCache && rb.meshes.length < 2) continue;
        const subCacheKey = `roller||${rKey}`;
        let mergedRolGeo = sigSubCache?.get(subCacheKey) || null;
        if (!mergedRolGeo) {
          const rGeos = [];
          for (const rm of rb.meshes) {
            relMat.multiplyMatrices(invRoller, rm.matrixWorld);
            rGeos.push(_bakeTransformedNonIndexedGeo(THREE, rm.geometry, relMat, false, true, rm.material.color));
          }
          mergedRolGeo = rGeos.length === 1 ? rGeos[0] : mergeGeometries(rGeos, false);
          for (const rg of rGeos) {
            if (rg !== mergedRolGeo) rg.dispose();
          }
          if (mergedRolGeo) {
            mergedRolGeo.computeBoundingBox();
            mergedRolGeo.computeBoundingSphere();
            mergedRolGeo.userData = { _sharedCached: isSharedCache };
            if (sigSubCache) sigSubCache.set(subCacheKey, mergedRolGeo);
          }
        }
        if (mergedRolGeo) {
          const mergedRolMesh = new THREE.Mesh(mergedRolGeo, rb.material);
          mergedRolMesh.castShadow = rb.meshes.some(m => m.castShadow !== false);
          mergedRolMesh.receiveShadow = rb.meshes.some(m => m.receiveShadow !== false);
          mergedRolMesh.updateMatrix();
          mergedRolMesh.matrixAutoUpdate = false;
          for (const rm of rb.meshes) {
            if (rm.geometry) candidateDisposeGeos.add(rm.geometry);
            rm.parent?.remove(rm);
          }
          rollerGrp.add(mergedRolMesh);
        }
      }
    }
  }

  // 2. Thu thập các Mesh tĩnh còn lại dưới root:
  //    - Opaque non-emissive MeshStandardMaterial không chứa color map -> 2 nhóm vertexColors dùng chung (vcol|matte, vcol|metal)
  //    - Các Mesh còn lại (băng PVC có map vân, giấy SOP, bóng tiếp xúc, đèn LED phát sáng) -> gộp theo (material, depthWriteFlag, attrSig)
  const buckets = new Map();

  root.traverse(obj => {
    if (!obj.isMesh || !obj.geometry || !obj.material || Array.isArray(obj.material)) return;
    if (obj.visible === false) return;

    let cur = obj;
    let skip = false;
    while (cur && cur !== root) {
      if (cur.visible === false || cur.name === 'belt_pitch_marks' || _isPreservedConveyorNode(cur)) {
        skip = true;
        break;
      }
      cur = cur.parent;
    }
    if (skip) return;

    const m = obj.material;
    if (_isEligibleConvVColMat(m)) {
      const kind = (m.metalness ?? 0) >= 0.45 ? 'metal' : 'matte';
      const bKey = `vcol|${kind}`;
      let bucket = buckets.get(bKey);
      if (!bucket) {
        bucket = {
          bKey,
          isVCol: true,
          material: _getSharedConvVColMat(THREE, kind),
          depthWriteFlag: 1,
          hasUv: false,
          hasCol: true,
          meshes: []
        };
        buckets.set(bKey, bucket);
      }
      bucket.meshes.push(obj);
      return;
    }

    const mId = _getGlobalMatId(m);
    const depthWriteFlag = m.depthWrite === false ? 0 : 1;
    const uvAttr = obj.geometry.getAttribute('uv');
    const colAttr = obj.geometry.getAttribute('color');
    const attrSig = `${uvAttr ? uvAttr.itemSize : 0}|${colAttr ? colAttr.itemSize : 0}`;
    const bKey = `mat|${mId}|${depthWriteFlag}|${attrSig}`;

    let bucket = buckets.get(bKey);
    if (!bucket) {
      bucket = {
        bKey,
        isVCol: false,
        material: m,
        depthWriteFlag,
        hasUv: Boolean(uvAttr),
        hasCol: Boolean(colAttr),
        meshes: []
      };
      buckets.set(bKey, bucket);
    }
    bucket.meshes.push(obj);
  });

  const invRoot = root.matrixWorld.clone().invert();
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length === 1) {
      const onlyMesh = bucket.meshes[0];
      const alreadyDirectShared = !bucket.isVCol &&
        onlyMesh.parent === root &&
        Boolean(onlyMesh.geometry?.userData?._sharedCached) &&
        onlyMesh.scale.x === 1 && onlyMesh.scale.y === 1 && onlyMesh.scale.z === 1 &&
        onlyMesh.rotation.x === 0 && onlyMesh.rotation.y === 0 && onlyMesh.rotation.z === 0;
      if (!isSharedCache || alreadyDirectShared) {
        onlyMesh.updateMatrix();
        onlyMesh.matrixAutoUpdate = false;
        continue;
      }
    }

    const subCacheKey = `root||${bucket.bKey}`;
    let mergedGeo = sigSubCache?.get(subCacheKey) || null;
    if (!mergedGeo) {
      const geos = [];
      for (const srcMesh of bucket.meshes) {
        relMat.multiplyMatrices(invRoot, srcMesh.matrixWorld);
        geos.push(_bakeTransformedNonIndexedGeo(
          THREE,
          srcMesh.geometry,
          relMat,
          bucket.hasUv,
          bucket.hasCol,
          bucket.isVCol ? srcMesh.material.color : null
        ));
      }
      mergedGeo = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      for (const g of geos) {
        if (g !== mergedGeo) g.dispose();
      }
      if (!mergedGeo) continue;

      mergedGeo.computeBoundingBox();
      mergedGeo.computeBoundingSphere();
      mergedGeo.userData = { _sharedCached: isSharedCache };
      if (sigSubCache) sigSubCache.set(subCacheKey, mergedGeo);
    }

    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
    mergedMesh.castShadow = bucket.depthWriteFlag !== 0 && bucket.meshes.some(m => m.castShadow !== false);
    mergedMesh.receiveShadow = bucket.depthWriteFlag !== 0 && bucket.meshes.some(m => m.receiveShadow !== false);
    mergedMesh.updateMatrix();
    mergedMesh.matrixAutoUpdate = false;
    root.add(mergedMesh);

    for (const srcMesh of bucket.meshes) {
      if (srcMesh.geometry) candidateDisposeGeos.add(srcMesh.geometry);
      srcMesh.parent?.remove(srcMesh);
    }
  }

  // 3. Dọn các Group trung gian rỗng không thuộc nhóm bảo toàn & khóa ma trận các Group tĩnh còn lại
  const pruneStaticGroups = (node, insidePreserved = false) => {
    const preservedSelf = insidePreserved || node.name === 'belt_pitch_marks' || _isPreservedConveyorNode(node);
    let hasPreservedChild = false;
    for (let i = node.children.length - 1; i >= 0; i--) {
      if (pruneStaticGroups(node.children[i], preservedSelf)) {
        hasPreservedChild = true;
      }
    }
    const keepDynamic = preservedSelf || hasPreservedChild;
    if (node === root || keepDynamic) return keepDynamic;
    if (
      node.parent &&
      node.children.length === 0 &&
      !node.isMesh &&
      !node.isSprite &&
      !node.isLine &&
      !node.isLight
    ) {
      node.parent.remove(node);
      return false;
    }
    if (!node.isMesh && !node.isSprite) {
      node.updateMatrix();
      node.matrixAutoUpdate = false;
    }
    return false;
  };
  pruneStaticGroups(root, false);

  // 4. Giải phóng sạch các BufferGeometry tạm thời (chỉ dispose khi !_sharedCached và không còn gắn trên cây)
  if (candidateDisposeGeos.size > 0) {
    const stillUsedGeos = new Set();
    root.traverse(obj => {
      if (obj.geometry) stillUsedGeos.add(obj.geometry);
    });
    for (const geo of candidateDisposeGeos) {
      if (geo && !geo.userData?._sharedCached && !stillUsedGeos.has(geo)) {
        geo.dispose?.();
      }
    }
  }

  return root;
}

export const BELT_CONVEYOR_1M_MODULE = {
  // Định danh chuẩn để nạp vào Kho Part & Thư viện
  tplId: 'mod-belt-conveyor-1m',
  category: 'conveyor',
  domain: 'factory',
  shape: 'parametric_module',
  moduleId: 'belt_conveyor_1m',
  name: 'Băng tải PVC 1m (Chi tiết cao)',
  codePrefix: 'BCV',
  layer: '3_CONVEYOR',
  color: '#0d7a5f',
  // Kích thước mặc định 1 mét: Dài 1000 × Rộng khung 600 × Cao mặt băng 800 mm
  l: 1000,
  w: 600,
  h: 800,
  hasInOutPorts: true,
  workers: 0,
  cycle: 0,
  power: 0.4,

  /**
   * Dựng mô hình 3D chi tiết cao, tự động co giãn đoạn thân giữa mà giữ nguyên tỷ lệ cơ khí 2 đầu động cơ!
   */
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const geos = getSharedPartsGeo(THREE);
    const root = new THREE.Group();

    // Chuyển kích thước mục tiêu sang mét (giới hạn an toàn tối thiểu để 2 đầu động cơ không chồng nhau)
    const L = Math.max(0.45, (part.l || 1000) * MM);
    const W = Math.max(0.28, (part.w || 600) * MM);
    const slope = getConveyorSlopeMetrics(part);
    const isSloped = slope.isSloped;
    const deckPos = slope.deckPos;
    const isSlimAux = slope.isSlimAux;
    const H = isSlimAux
      ? Math.max(0.09, (part.h || 110) * MM)
      : (isSloped ? slope.h1M : Math.max(0.20, (part.h || 800) * MM));
    const isLowReturn = !isSlimAux && ((isSloped ? slope.maxHM : H) < 0.45 || part.assetId === 'CNV_JIG_RETURN_01' || Boolean(part.traits?.is_return_conveyor));
    const isCompact = isLowReturn || isSlimAux;

    // Khi băng tải đặt nghiêng 2 đầu (hStart != hEnd): dựng toàn bộ thân băng bên trong deckGroup xoay theo slopeAngleRad,
    // giữ hệ chân đỡ & phụ kiện đứng tuyệt đối thẳng đứng theo trục Y trong root!
    let deckRoot = root;
    let deckL = L;
    let deckTopY = H;
    if (isSloped) {
      const deckGroup = new THREE.Group();
      deckGroup.name = 'conveyor_sloped_deck';
      deckGroup.position.set(0, slope.midHM, 0);
      deckGroup.rotation.z = slope.slopeAngleRad;
      root.add(deckGroup);
      deckRoot = deckGroup;
      deckL = slope.slopeLenM;
      deckTopY = 0;
    }

    // Thông số cơ khí cố định chuẩn công nghiệp (KHÔNG bị kéo giãn khi tăng L!)
    const drumR = isSlimAux ? 0.020 : isLowReturn ? 0.026 : 0.048;    // Lô chủ/bị động nhỏ gọn cho tầng phụ ±11cm
    const beltThick = isSlimAux ? 0.004 : isLowReturn ? 0.005 : 0.006;
    const drumY = deckTopY - (drumR + beltThick);  // Tâm trục hai tang trống -> đỉnh băng đúng cao độ mặt băng
    const endMargin = isSlimAux ? 0.036 : isLowReturn ? 0.042 : 0.062;
    const drumSpan = Math.max(0.20, deckL - endMargin * 2);
    const halfSpan = drumSpan * 0.5;

    const frameProfileH = isSlimAux ? 0.044 : isLowReturn ? 0.052 : 0.080;
    const frameProfileT = isCompact ? 0.028 : 0.036;
    const railZ = W * 0.5 - frameProfileT * 0.5;  // Tọa độ Z tâm 2 dầm sườn nhôm trái/phải
    const beltW = Math.max(0.14, W - frameProfileT * 2 - 0.024);

    const addBox = (sx, sy, sz, px, py, pz, mat, parent = root) => {
      const m = new THREE.Mesh(geos.unitBox, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      parent.add(m);
      return m;
    };

    const addCylZ = (radius, lenZ, px, py, pz, mat, parent = root) => {
      const m = new THREE.Mesh(geos.unitCylX, mat);
      m.rotation.x = Math.PI / 2;
      m.scale.set(radius * 2, lenZ, radius * 2);
      m.position.set(px, py, pz);
      parent.add(m);
      return m;
    };

    const addCylX = (radius, lenX, px, py, pz, mat, parent = root) => {
      const m = new THREE.Mesh(geos.unitCylX, mat);
      m.rotation.z = Math.PI / 2;
      m.scale.set(radius * 2, lenX, radius * 2);
      m.position.set(px, py, pz);
      parent.add(m);
      return m;
    };

    const addDeckBox = (sx, sy, sz, px, py, pz, mat, parent = deckRoot) => addBox(sx, sy, sz, px, py, pz, mat, parent);
    const addDeckCylZ = (radius, lenZ, px, py, pz, mat, parent = deckRoot) => addCylZ(radius, lenZ, px, py, pz, mat, parent);
    const addDeckCylX = (radius, lenX, px, py, pz, mat, parent = deckRoot) => addCylX(radius, lenX, px, py, pz, mat, parent);

    // ======================================================================
    // 1. DẢI BĂNG TẢI PVC XANH NGỌC ÔM TRÒN 2 LÔ + VẠCH CHIA Ô (30cm) + TẤM TRƯỢT INOX ĐỠ BĂNG
    // ======================================================================
    const beltGeo = buildContinuousBeltGeometry(THREE, drumSpan, drumR, beltW, beltThick);
    const beltMesh = new THREE.Mesh(beltGeo, mats.pvcBeltGreen);
    beltMesh.position.set(0, drumY, 0);
    deckRoot.add(beltMesh);

    // Vạch kẻ ngang chia ô trên mặt băng (mỗi ô mặc định 30cm = 0.30m)
    const pitchCm = Math.max(10, Math.min(200, Number(part.pitchCm) || Number(part.traits?.conveyor_path?.pitch_cm) || 30));
    const pitchM = pitchCm * 0.01;
    const markSpan = Math.max(0.16, drumSpan - 0.015);
    const markHalf = markSpan * 0.5;
    const safeHalf = Math.max(0, markHalf - pitchM * 0.5);
    const markCount = Math.max(1, Math.floor((safeHalf * 2) / pitchM) + 1);
    const firstMarkX = -((markCount - 1) * 0.5) * pitchM;
    const markMat = isLowReturn ? mats.pitchMarkReturn : mats.pitchMarkWhite;
    const pitchMarksGrp = new THREE.Group();
    pitchMarksGrp.name = 'belt_pitch_marks';
    pitchMarksGrp.userData = {
      pitchM,
      halfSpan: markHalf,
      maxSlideHalfM: Math.min(pitchM * 0.5, markHalf),
      beltY: deckTopY + 0.0014,
      markMat
    };
    for (let i = 0; i < markCount; i++) {
      const mx = firstMarkX + i * pitchM;
      const bar = new THREE.Mesh(geos.unitBox, markMat);
      bar.scale.set(0.0055, 0.0018, Math.max(0.06, beltW - 0.056));
      bar.position.set(mx, deckTopY + 0.0014, 0);
      bar.castShadow = false;
      bar.receiveShadow = false;
      pitchMarksGrp.add(bar);
    }
    deckRoot.add(pitchMarksGrp);

    // Tấm thép phẳng đỡ mặt băng trên (Slider Bed)
    addDeckBox(drumSpan - 0.02, 0.008, beltW + 0.012, 0, drumY + drumR - 0.005, 0, mats.sliderBed);

    // ======================================================================
    // 2. KHUNG SƯỜN NHÔM ĐỊNH HÌNH 40×80 (CÓ RÃNH ÂM T-SLOT CHẠY DỌC ĐOẠN GIỮA)
    // ======================================================================
    const sideFrameLen = Math.max(0.16, drumSpan - 0.06);
    for (const side of [-1, 1]) {
      const fz = side * railZ;
      // Thân nhôm 40x80 chính
      addDeckBox(sideFrameLen, frameProfileH, frameProfileT, 0, drumY, fz, mats.aluminum);
      // 2 đường rãnh chữ T âm màu tối chạy suốt mặt ngoài khung nhôm (đặc trưng nhôm định hình!)
      const slotZ = fz + side * (frameProfileT * 0.5 + 0.001);
      addDeckBox(sideFrameLen - 0.01, 0.007, 0.003, 0, drumY + 0.019, slotZ, mats.tSlot);
      addDeckBox(sideFrameLen - 0.01, 0.007, 0.003, 0, drumY - 0.019, slotZ, mats.tSlot);
    }

    // Dầm ngang liên kết bụng khung (tự rải thêm mỗi 1.2m khi băng tải kéo dài)
    const crossCount = Math.max(2, Math.floor(drumSpan / 1.1) + 1);
    for (let i = 0; i < crossCount; i++) {
      const tx = crossCount === 1 ? 0 : -halfSpan * 0.72 + (i / (crossCount - 1)) * (drumSpan * 0.72);
      addDeckBox(0.036, 0.036, W - frameProfileT * 2, tx, drumY - 0.015, 0, mats.castAluminum);
      // Con lăn đỡ nhánh băng hồi bên dưới cho các băng tải dài > 1.8m
      if (deckL >= 1.8 && i > 0 && i < crossCount - 1) {
        addDeckCylZ(0.018, beltW + 0.01, tx, drumY - drumR - 0.016, 0, mats.galvanizedSteel);
      }
    }

    // ======================================================================
    // 3. ĐẦU BỊ ĐỘNG / ĐẦU CĂNG BĂNG (TRÁI -X: CỐ ĐỊNH TỶ LỆ CƠ KHÍ 1:1)
    // ======================================================================
    // Lô bị động thép mạ kẽm sáng + trục xuyên tâm
    addDeckCylZ(drumR - 0.001, beltW + 0.016, -halfSpan, drumY, 0, mats.stainless);
    addDeckCylZ(0.014, W + 0.036, -halfSpan, drumY, 0, mats.stainless);

    for (const side of [-1, 1]) {
      const fz = side * railZ;
      const outerZ = fz + side * (frameProfileT * 0.5 + 0.008);
      // Má thép đầu hồi + Rãnh trượt tăng đơ căng băng
      addDeckBox(0.115, 0.094, 0.012, -halfSpan + 0.01, drumY, outerZ, mats.castAluminum);
      addDeckBox(0.056, 0.026, 0.016, -halfSpan + 0.006, drumY, outerZ + side * 0.005, mats.tSlot);
      // Gối đỡ bi trượt căng băng + Vít me M12 thò ra đầu trái
      addDeckBox(0.044, 0.052, 0.022, -halfSpan, drumY, outerZ + side * 0.011, mats.bearingCast);
      addDeckCylX(0.006, 0.055, -halfSpan - 0.042, drumY, outerZ + side * 0.008, mats.stainless);
      // Ê-cu lục giác khóa tăng đơ
      const nut = new THREE.Mesh(geos.hexNut, mats.galvanizedSteel);
      nut.rotation.z = Math.PI / 2;
      nut.position.set(-halfSpan - 0.054, drumY, outerZ + side * 0.008);
      deckRoot.add(nut);
    }

    // ======================================================================
    // 4. ĐẦU CHỦ ĐỘNG & CỤM ĐỘNG CƠ GIẢM TỐC (PHẢI +X: CỐ ĐỊNH TỶ LỆ CƠ KHÍ 1:1)
    // ======================================================================
    // Lô chủ động bọc cao su nhám đen bám băng + trục thép (gắn node roller_group để mô phỏng quay quanh đúng tâm trục)
    const rollerGroup = new THREE.Group();
    rollerGroup.name = 'roller_group';
    rollerGroup.userData.localAxlePivot = true;
    rollerGroup.position.set(halfSpan, drumY, 0);
    deckRoot.add(rollerGroup);
    addDeckCylZ(drumR - 0.0005, beltW + 0.014, 0, 0, 0, mats.rubberBlack, rollerGroup);
    addDeckCylZ(0.016, W + 0.055, 0, 0, 0, mats.stainless, rollerGroup);

    for (const side of [-1, 1]) {
      const fz = side * railZ;
      const outerZ = fz + side * (frameProfileT * 0.5 + 0.008);
      // Bích thép đầu chủ động
      addDeckBox(0.115, 0.096, 0.012, halfSpan - 0.01, drumY, outerZ, mats.castAluminum);
      // Gối đỡ vòng bi mặt bích thoi UCFL204 + 2 đầu bu-lông lục giác
      addDeckBox(0.052, 0.088, 0.022, halfSpan, drumY, outerZ + side * 0.012, mats.bearingCast);
      addDeckCylZ(0.020, 0.028, halfSpan, drumY, outerZ + side * 0.014, mats.bearingCast);
      for (const by of [-0.032, 0.032]) {
        const bh = new THREE.Mesh(geos.boltHead, mats.stainless);
        bh.position.set(halfSpan, drumY + by, outerZ + side * 0.025);
        deckRoot.add(bh);
      }
    }

    // --- CỤM ĐỘNG CƠ GIẢM TỐC GẮN DƯỚI GẦM BĂNG TẢI (ĐÚNG THỰC TẾ NHÀ XƯỞNG) ---
    const isLowHeight = !isSlimAux && (isSloped ? slope.minHM : H) < 0.44;
    const motorScale = isSlimAux ? 0.44 : isLowHeight ? 0.58 : isLowReturn ? 0.55 : 1.0;
    let motorUnderX = halfSpan - (isCompact ? 0.13 : 0.22);
    let motorUnderY;
    if (isSloped) {
      // Nếu đầu +X hạ thấp hơn đầu -X và sát sàn (<0.36m), đẩy cụm motor lùi về phía cao hơn để không cấn sàn
      if (slope.h2M < slope.h1M && slope.h2M < 0.36) {
        motorUnderX = Math.max(-halfSpan + 0.22, -halfSpan * 0.25);
      }
      const rawMotY = isLowHeight
        ? (drumY - 0.060)
        : isLowReturn
          ? (drumY - 0.055)
          : (drumY - drumR - 0.105);
      const sinA = Math.sin(slope.slopeAngleRad);
      const cosA = Math.max(0.85, Math.cos(slope.slopeAngleRad));
      const deckYAtMot = slope.midHM + motorUnderX * sinA;
      const minCenterWorldY = 0.055 + 0.072 * motorScale;
      const curWorldY = deckYAtMot + rawMotY * cosA;
      motorUnderY = curWorldY < minCenterWorldY
        ? Math.min(drumY - 0.036, (minCenterWorldY - deckYAtMot) / cosA)
        : rawMotY;
    } else {
      motorUnderY = isSlimAux
        ? Math.max(0.028, drumY - 0.050)
        : isLowHeight
          ? Math.max(0.065, drumY - 0.060)
          : isLowReturn
            ? Math.max(0.065, drumY - 0.055)
            : Math.max(0.18, drumY - drumR - 0.105);
    }
    const motorGrp = new THREE.Group();
    motorGrp.position.set(motorUnderX, motorUnderY, 0);
    if (motorScale !== 1.0) motorGrp.scale.setScalar(motorScale);
    deckRoot.add(motorGrp);

    // Giá treo thép mạ kẽm bắt motor vào sườn dưới (-Z/+Z)
    addDeckBox(0.110, 0.055, Math.max(0.14, railZ * 2 - frameProfileT) * 0.72, 0, 0.058, 0, mats.galvanizedSteel, motorGrp);
    // Hộp số giảm tốc trục vuông góc nằm dưới gầm
    addDeckBox(0.108, 0.104, 0.104, 0.032, 0, -0.025, mats.gearbox, motorGrp);
    addDeckCylZ(0.026, 0.125, 0.032, 0, -0.025, mats.castAluminum, motorGrp);
    // Mặt bích + thân động cơ điện AC nằm ngang dọc dưới gầm
    addDeckCylX(0.056, 0.014, -0.028, 0, 0.015, mats.castAluminum, motorGrp);
    const mCenterX = -0.115;
    addDeckCylX(0.052, 0.160, mCenterX, 0, 0.015, mats.motorBody, motorGrp);
    for (let f = 0; f < 10; f++) {
      const ang = (f / 10) * Math.PI * 2;
      const fy = Math.sin(ang) * 0.053;
      const fz = 0.015 + Math.cos(ang) * 0.053;
      const fin = addDeckBox(0.132, 0.004, 0.010, mCenterX + 0.004, fy, fz, mats.motorBody, motorGrp);
      fin.rotation.x = -ang;
    }
    addDeckCylX(0.055, 0.044, mCenterX - 0.095, 0, 0.015, mats.bearingCast, motorGrp);
    addDeckBox(0.060, 0.030, 0.056, mCenterX + 0.01, -0.052, 0.015, mats.motorBody, motorGrp);

    // Hộp che dây đai truyền động từ gầm lên trục rulo chủ động (+X)
    if (!isCompact && Math.abs(halfSpan - motorUnderX) <= 0.42) {
      const beltCoverZ = -Math.max(0.08, railZ - frameProfileT * 0.75);
      const dxBelt = halfSpan - motorUnderX;
      const dyBelt = drumY - motorUnderY;
      const beltSpan = Math.hypot(dxBelt, dyBelt);
      const beltGuard = addDeckBox(beltSpan + 0.055, 0.054, 0.028, (halfSpan + motorUnderX) * 0.5, (drumY + motorUnderY) * 0.5, beltCoverZ, mats.darkCharcoal);
      beltGuard.rotation.z = Math.atan2(dyBelt, dxBelt);
    }

    // --- HỘP Ổ CẮM TĨNH ĐIỆN MÀU VÀNG TREO DƯỚI GẦM DỌC SƯỜN BĂNG TẢI ---
    if (!isCompact) {
      const boxInterval = 1.5;
      const nBoxes = Math.max(1, Math.floor((deckL - 0.4) / boxInterval));
      const esdBoxY = drumY - frameProfileH * 0.5 - 0.026;
      for (let bi = 0; bi < nBoxes; bi++) {
        const bx = nBoxes === 1 ? 0 : -halfSpan + 0.45 + (bi * (deckL - 0.90)) / Math.max(1, nBoxes - 1);
        for (const zSide of [-1, 1]) {
          addDeckBox(0.115, 0.048, 0.046, bx, esdBoxY, zSide * (railZ - 0.018), mats.safetyYellow);
          addDeckCylZ(0.008, 0.008, bx - 0.028, esdBoxY, zSide * (railZ + 0.008), mats.startGreen);
        }
      }
    }

    // ======================================================================
    // 5. THANH CHẮN DẪN HƯỚNG SẢN PHẨM INOX (PHỤ KIỆN BẬT/TẮT RIÊNG TỪNG MẶT TRÁI / PHẢI)
    // ======================================================================
    const acc = normalizeAccessories(part.accessories, isLowReturn);
    const activeGuideSides = [];
    if (acc.guide.left) activeGuideSides.push(-1);
    if (acc.guide.right) activeGuideSides.push(1);

    if (activeGuideSides.length) {
      const guideRailLen = Math.max(0.24, deckL - 0.08);
      const guideY = deckTopY + 0.046;
      const guideInnerZ = beltW * 0.5 + 0.008;

      for (const side of activeGuideSides) {
        addDeckCylX(0.006, guideRailLen, 0, guideY, side * guideInnerZ, mats.stainless);
      }

      const clampPairs = Math.max(2, Math.round(guideRailLen / 0.72) + 1);
      for (let i = 0; i < clampPairs; i++) {
        const cx = clampPairs === 1
          ? 0
          : -guideRailLen * 0.42 + (i / (clampPairs - 1)) * (guideRailLen * 0.84);
        if (Math.abs(cx - halfSpan) < 0.14) continue;

        for (const side of activeGuideSides) {
          const fz = side * (railZ + frameProfileT * 0.5);
          addDeckBox(0.028, 0.038, 0.024, cx, drumY + 0.01, fz + side * 0.012, mats.plasticBlack);
          const rodH = guideY - drumY + 0.02;
          const rod = new THREE.Mesh(geos.unitCylX, mats.stainless);
          rod.scale.set(0.010, rodH, 0.010);
          rod.position.set(cx, drumY + rodH * 0.5 - 0.005, fz + side * 0.014);
          deckRoot.add(rod);
          const armSpan = Math.abs(fz + side * 0.014 - side * guideInnerZ);
          addDeckCylZ(0.005, armSpan + 0.015, cx, guideY, (fz + side * 0.014 + side * guideInnerZ) * 0.5, mats.stainless);
          const knob = new THREE.Mesh(geos.starKnob, mats.plasticBlack);
          knob.position.set(cx, drumY + 0.012, fz + side * 0.028);
          deckRoot.add(knob);
        }
      }
    }

    // ======================================================================
    // 6. HỆ CHÂN ĐỠ KHUNG NHÔM CHỮ H HOẶC NGÀM KẸP / PAT TREO GỌN (LUÔN ĐỨNG THẲNG TRONG root!)
    // ======================================================================
    const flatLegTopY = drumY - frameProfileH * 0.5;
    const frameDropM = (drumR + beltThick + frameProfileH * 0.5) / Math.max(0.85, Math.cos(slope.slopeAngleRad));
    if (isSlimAux) {
      const legInset = Math.min(0.18, L * 0.18);
      const legSpan = Math.max(0.12, L - legInset * 2);
      const numStands = Math.max(2, Math.ceil(legSpan / 1.45) + 1);
      for (let s = 0; s < numStands; s++) {
        const lx = numStands === 1 ? 0 : -legSpan * 0.5 + (s / (numStands - 1)) * legSpan;
        for (const side of [-1, 1]) {
          const lz = side * railZ;
          if (deckPos === 'lower') {
            // Pat treo chữ L móc lên dầm băng chính phía trên (+11cm trên mặt băng phụ!)
            const hangTopY = H + 0.11;
            const hangH = Math.max(0.12, hangTopY - flatLegTopY);
            addBox(0.030, hangH, 0.026, lx, flatLegTopY + hangH * 0.5, lz + side * 0.016, mats.aluminum);
            addBox(0.068, 0.016, 0.044, lx, hangTopY - 0.008, lz + side * 0.004, mats.castAluminum);
          } else {
            // Chân kẹp thấp gọn (~6cm) kê khít lên mặt sườn băng tải chính bên dưới (đủ chỗ động cơ dưới gầm!)
            const footH = Math.max(0.025, flatLegTopY);
            addBox(0.032, footH, 0.032, lx, footH * 0.5, lz, mats.aluminum);
            addBox(0.068, 0.014, 0.048, lx, 0.007, lz, mats.castAluminum);
          }
        }
      }
    } else if (isSloped || flatLegTopY > 0.06) {
      const legW = isLowReturn ? 0.030 : 0.040; // Nhôm vuông 40x40mm (30x30 cho băng dưới)

      // Khoảng lùi chân đầu tiên & tự động thêm chân giữa mỗi ~1.85m khi băng tải dài!
      const legInset = Math.min(0.20, L * 0.20);
      const legSpan = Math.max(0.12, L - legInset * 2);
      const numStands = Math.max(2, Math.ceil(legSpan / 1.85) + 1);

      for (let s = 0; s < numStands; s++) {
        const lx = numStands === 1 ? 0 : -legSpan * 0.5 + (s / (numStands - 1)) * legSpan;
        const standTopY = isSloped
          ? Math.max(0.08, slope.heightAtLocalXM(lx) - frameDropM)
          : flatLegTopY;
        const footStemH = isSloped
          ? Math.min(0.068, Math.max(0.022, standTopY * 0.30))
          : Math.min(0.068, standTopY * 0.32);
        const postH = Math.max(0.04, standTopY - footStemH);

        for (const side of [-1, 1]) {
          const lz = side * railZ;
          // Cột đứng nhôm 40x40
          addBox(legW, postH, legW, lx, footStemH + postH * 0.5, lz, mats.aluminum);
          // Rãnh T-slot mặt ngoài chân nhôm
          if (postH >= 0.07) {
            addBox(0.006, postH - 0.02, 0.003, lx, footStemH + postH * 0.5, lz + side * (legW * 0.5 + 0.001), mats.tSlot);
          }
          // Ke góc tam giác nhôm đúc liên kết chân với dầm sườn trên
          const gussetH = Math.min(0.056, postH * 0.65);
          addBox(0.076, gussetH, 0.032, lx, standTopY - gussetH * 0.5, lz, mats.castAluminum);

          // Ty ren tăng chỉnh Inox M16 + Đai ốc hãm + Bát đế cao su đen chống trượt
          const stem = new THREE.Mesh(geos.threadStem, mats.stainless);
          stem.scale.set(1, footStemH, 1);
          stem.position.set(lx, footStemH * 0.5, lz);
          root.add(stem);

          const lockNut = new THREE.Mesh(geos.hexNut, mats.galvanizedSteel);
          lockNut.position.set(lx, Math.max(0.024, footStemH - 0.008), lz);
          root.add(lockNut);

          const pad = new THREE.Mesh(geos.footPad, mats.rubberBlack);
          pad.position.set(lx, 0.009, lz);
          root.add(pad);

          // Bóng tiếp xúc mềm ngay dưới chân đế giúp băng tải bám chắc mặt sàn
          const sh = new THREE.Mesh(geos.shadowDisc, mats.contactShadow);
          sh.position.set(lx, 0.002, lz);
          root.add(sh);
        }

        // Thanh giằng ngang chữ H liên kết 2 chân trái-phải (chỉ dựng khi postH >= 0.20 để tránh cấn motor khi hạ thấp)
        if (postH >= 0.20) {
          const tieY = Math.min(footStemH + 0.15, footStemH + postH * 0.35);
          addBox(0.036, 0.036, W - legW * 2, lx, tieY, 0, mats.aluminum);
        }
        // Thêm thanh giằng trên nếu băng tải cao > 0.9m
        if (postH > 0.72) {
          addBox(0.036, 0.036, W - legW * 2, lx, standTopY - 0.06, 0, mats.castAluminum);
        }
      }
    }

    // ======================================================================
    // 7. CÁC PHỤ KIỆN LẮP KÈM (THÁI BẢN, RÃNH 10CM, ĐÈN, SOP, VÍT, HỘP ESD, KHAY, NÚT START)
    // ======================================================================
    buildConveyorAccessories3D(THREE, part, acc, { addBox, addCylX, addCylZ, root, geos, hasOwnGuide: true });
    const cacheSig = `belt1m|${Math.round(L * 1000)}|${Math.round(W * 1000)}|${slope.hStartMm}|${slope.hEndMm}|${deckPos}|${isLowReturn ? 1 : 0}|p${pitchCm}|${part.assetId || ''}|${buildConveyorStaticAccSig(part, isLowReturn)}`;
    mergeConveyorStaticMeshes(THREE, root, cacheSig);

    return root;
  },

  /**
   * Sinh ký hiệu Bản vẽ Kỹ thuật 2D chuẩn AutoCAD theo đúng kích thước L × W hiện tại!
   * Giữ đúng tỷ lệ hộp động cơ giảm tốc đầu phải và hai lô tang trống ở hai đầu dù L kéo dài bao nhiêu!
   */
  build2D(part) {
    const L = Math.max(450, part.l || 1000);
    const W = Math.max(280, part.w || 600);
    const hl = L * 0.5;
    const hw = W * 0.5;
    const railT = 38;
    const beltHW = Math.max(70, hw - railT - 12);
    const endInset = 62;
    const drumHalfSpan = Math.max(100, hl - endInset);

    const polylines = [
      // Khung bao ngoài thân băng tải
      { pts: [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]], closed: true },
      // Dầm nhôm định hình trái & phải
      { pts: [[-hl, -hw + railT], [hl, -hw + railT]], closed: false },
      { pts: [[-hl, hw - railT], [hl, hw - railT]], closed: false },
      // Hai mép dải băng PVC chạy giữa
      { pts: [[-drumHalfSpan, -beltHW], [drumHalfSpan, -beltHW]], closed: false },
      { pts: [[-drumHalfSpan, beltHW], [drumHalfSpan, beltHW]], closed: false },
      // Lô tang trống bị động (đầu trái) + 2 vít tăng đơ căng băng
      { pts: [[-drumHalfSpan - 35, -beltHW], [-drumHalfSpan - 35, beltHW]], closed: false },
      { pts: [[-drumHalfSpan + 35, -beltHW], [-drumHalfSpan + 35, beltHW]], closed: false },
      { pts: [[-hl, -hw + 18], [-hl - 48, -hw + 18]], closed: false },
      { pts: [[-hl, hw - 18], [-hl - 48, hw - 18]], closed: false },
      // Lô tang trống chủ động (đầu phải)
      { pts: [[drumHalfSpan - 38, -beltHW], [drumHalfSpan - 38, beltHW]], closed: false },
      { pts: [[drumHalfSpan + 38, -beltHW], [drumHalfSpan + 38, beltHW]], closed: false },
      // Hình chiếu bằng Cụm Hộp Giảm Tốc + Động Cơ Điện gắn sườn phải (+X, +Y) — Cố định kích thước cơ khí!
      {
        pts: [
          [drumHalfSpan - 55, hw],
          [drumHalfSpan + 55, hw],
          [drumHalfSpan + 55, hw + 115],
          [drumHalfSpan - 55, hw + 115]
        ],
        closed: true
      },
      {
        pts: [
          [drumHalfSpan - 255, hw + 14],
          [drumHalfSpan - 55, hw + 14],
          [drumHalfSpan - 55, hw + 122],
          [drumHalfSpan - 255, hw + 122]
        ],
        closed: true
      },
      // Hộp điều khiển E-Stop bên sườn
      {
        pts: [
          [Math.max(-hl + 120, drumHalfSpan - 420), hw],
          [Math.max(-hl + 255, drumHalfSpan - 285), hw],
          [Math.max(-hl + 255, drumHalfSpan - 285), hw + 52],
          [Math.max(-hl + 120, drumHalfSpan - 420), hw + 52]
        ],
        closed: true
      },
      // Mũi tên hướng chạy băng tải ở tâm
      { pts: [[-Math.min(220, hl * 0.35), 0], [Math.min(220, hl * 0.35), 0]], closed: false },
      {
        pts: [
          [Math.min(220, hl * 0.35) - 75, -55],
          [Math.min(220, hl * 0.35), 0],
          [Math.min(220, hl * 0.35) - 75, 55]
        ],
        closed: false
      }
    ];

    const pitchMm = Math.max(100, Math.min(2000, (Number(part.pitchCm) || Number(part.traits?.conveyor_path?.pitch_cm) || 30) * 10));
    for (let px = -drumHalfSpan + pitchMm; px < drumHalfSpan - 20; px += pitchMm) {
      polylines.push({ pts: [[px, -beltHW], [px, beltHW]], closed: false });
    }

    const isLow = (part.h || 800) < 450 || part.assetId === 'CNV_JIG_RETURN_01' || Boolean(part.traits?.is_return_conveyor);
    const acc = normalizeAccessories(part.accessories, isLow);
    const acc2d = buildConveyorAccessories2D(part, acc);
    polylines.push(...acc2d.polylines);
    return { polylines, circles: acc2d.circles };
  }
};
