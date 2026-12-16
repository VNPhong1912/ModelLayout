// ==========================================================================
// Bộ Đọc Mô Hình 3D CAD: STEP / IGES (occt-import-js WASM) + GLB/GLTF/OBJ/STL
// ==========================================================================

const OCCT_JS_URL = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/occt-import-js.js';
const OCCT_BASE_URL = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';

let _occtPromise = null;

async function getOcctInstance() {
  if (_occtPromise) return _occtPromise;
  _occtPromise = (async () => {
    if (!window.occtimportjs) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = OCCT_JS_URL;
        s.onload = resolve;
        s.onerror = () => reject(new Error('Không tải được bộ giải mã STEP/IGES (cần kết nối Internet lần đầu).'));
        document.head.appendChild(s);
      });
    }
    return window.occtimportjs({
      locateFile: (name) => OCCT_BASE_URL + name
    });
  })();
  return _occtPromise;
}

/**
 * Đọc file .step / .stp / .iges / .igs thành THREE.Group giữ nguyên màu từng chi tiết
 */
export async function loadStepOrIgesBuffer(THREE, arrayBuffer, ext = 'step') {
  const occt = await getOcctInstance();
  const bytes = new Uint8Array(arrayBuffer);
  const isIges = ext === 'iges' || ext === 'igs';

  const params = {
    linearUnit: 'millimeter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: 0.003,
    angularDeflection: 0.35
  };

  const result = isIges
    ? occt.ReadIgesFile(bytes, params)
    : occt.ReadStepFile(bytes, params);

  if (!result || !result.success || !result.meshes?.length) {
    throw new Error('Không đọc được hình khối 3D từ file STEP/IGES này.');
  }

  const group = new THREE.Group();
  // File STEP được occt xuất theo đơn vị mm và thường lấy trục Z hướng lên -> đổi sang mét & trục Y hướng lên
  const MM = 0.001;

  for (const m of result.meshes) {
    if (!m.attributes?.position?.array?.length) continue;
    const geo = new THREE.BufferGeometry();
    const pos = Float32Array.from(m.attributes.position.array);
    for (let i = 0; i < pos.length; i++) pos[i] *= MM;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));

    if (m.attributes.normal?.array?.length) {
      geo.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(m.attributes.normal.array), 3));
    }
    if (m.index?.array?.length) {
      const idxArr = pos.length / 3 > 65535
        ? Uint32Array.from(m.index.array)
        : Uint16Array.from(m.index.array);
      geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();

    let color = new THREE.Color('#94a3b8');
    if (Array.isArray(m.color) && m.color.length >= 3) {
      color = new THREE.Color(m.color[0], m.color[1], m.color[2]);
    }
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.48,
      metalness: 0.25
    });

    const mesh = new THREE.Mesh(geo, mat);
    group.add(mesh);
  }

  // Hệ tọa độ CAD cơ khí thường Z-up -> xoay -90° quanh trục X để Z thành Y-up
  const wrapper = new THREE.Group();
  group.rotation.x = -Math.PI / 2;
  wrapper.add(group);
  return wrapper;
}

/**
 * Đọc các định dạng 3D phổ biến: GLB, GLTF, OBJ, STL
 */
export async function loadStandard3DBuffer(THREE, arrayBuffer, ext) {
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('../lib/GLTFLoader.js');
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.parse(arrayBuffer, '', resolve, reject);
    });
    return gltf.scene || gltf.scenes?.[0];
  }

  if (ext === 'obj') {
    const { OBJLoader } = await import('../lib/OBJLoader.js');
    const text = new TextDecoder('utf-8').decode(arrayBuffer);
    const obj = new OBJLoader().parse(text);
    const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5, metalness: 0.15 });
    obj.traverse(c => {
      if (c.isMesh) {
        if (!c.geometry.attributes.normal) c.geometry.computeVertexNormals();
        c.material = mat;
      }
    });
    return obj;
  }

  if (ext === 'stl') {
    const { STLLoader } = await import('../lib/STLLoader.js');
    const geo = new STLLoader().parse(arrayBuffer);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.48, metalness: 0.22 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2; // STL CAD thường Z-up
    const g = new THREE.Group();
    g.add(mesh);
    return g;
  }

  throw new Error(`Chưa hỗ trợ định dạng .${ext}`);
}
