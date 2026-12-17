// ==========================================================================
// Kệ Giá Liệu Mái Nhà Độc Lập (1–2 Tầng · Chéo / Ngang · 1 Mặt / 2 Mặt)
// Đặt độc lập bên ngoài / nối ghép sát cạnh băng tải hoặc giữa 2 chuyền đối diện!
// ==========================================================================

import { getMechanicalMaterials } from './materials.js';
import { mergeConveyorStaticMeshes } from './beltConveyor1m.js';

const MM = 0.001;

let _matShelfGeos = null;
function getMatShelfGeos(THREE) {
  if (_matShelfGeos && _matShelfGeos.THREE === THREE) return _matShelfGeos;
  _matShelfGeos = {
    THREE,
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    footPad: new THREE.CylinderGeometry(0.022, 0.025, 0.016, 12),
    shadowDisc: new THREE.CircleGeometry(0.036, 14)
  };
  _matShelfGeos.shadowDisc.rotateX(-Math.PI / 2);
  for (const [k, item] of Object.entries(_matShelfGeos)) {
    if (k === 'THREE' || !item) continue;
    item.userData = { ...(item.userData || {}), _sharedCached: true };
  }
  return _matShelfGeos;
}

let _matShelfMats = null;
function getMatShelfMats(THREE) {
  if (_matShelfMats && _matShelfMats.THREE === THREE) return _matShelfMats;
  const std = (hex, metal, rough, extra = {}) =>
    new THREE.MeshStandardMaterial({ color: new THREE.Color(hex), metalness: metal, roughness: rough, ...extra });
  _matShelfMats = {
    THREE,
    esdGreen: std('#0f7b53', 0.05, 0.56),
    esdLower: std('#0d6947', 0.06, 0.60),
    trimDark: std('#1e293b', 0.15, 0.58)
  };
  const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'emissiveMap', 'alphaMap', 'aoMap'];
  for (const [k, item] of Object.entries(_matShelfMats)) {
    if (k === 'THREE' || !item) continue;
    item.userData = { ...(item.userData || {}), _sharedCached: true };
    for (const tk of texKeys) {
      if (item[tk]) {
        item[tk].userData = { ...(item[tk].userData || {}), _sharedCached: true };
      }
    }
  }
  return _matShelfMats;
}

export function normalizeMaterialShelfSpec(part = {}) {
  const l = Math.max(600, Math.min(12000, Math.round(Number(part.l) || 2400)));
  const w = Math.max(300, Math.min(1400, Math.round(Number(part.w) || 600)));
  const tiers = Number(part.shelfTiers) === 1 ? 1 : 2;
  const tilt = part.shelfTilt === 'flat' ? 'flat' : 'slanted';
  const faces = Number(part.shelfFaces) === 1 ? 1 : 2;
  const h = tiers >= 2 ? 1480 : 1220;
  return { l, w, h, tiers, tilt, faces };
}

/**
 * Chiều cao mặt từng tầng giá liệu (mm) để cả 3D và hệ thống bề mặt đỡ (snap.js) đồng nhất tuyệt đối.
 */
export function getMaterialShelfTierHeightsMm(tiers = 2) {
  return tiers >= 2 ? [940, 1220] : [980];
}

export const MATERIAL_SHELF_RACK_MODULE = {
  tplId: 'asset:STR_MAT_SHELF_01',
  assetId: 'STR_MAT_SHELF_01',
  groupId: 6,
  category: 'station',
  domain: 'factory',
  shape: 'rack',
  moduleId: 'material_shelf_rack',
  name: 'Kệ giá liệu mái nhà (1-2T)',
  codePrefix: 'MSH',
  layer: '5_WORKSTATION',
  color: '#0f7b53',
  l: 2400,
  w: 600,
  h: 1480,
  shelfTiers: 2,
  shelfTilt: 'slanted',
  shelfFaces: 2,
  hasInOutPorts: false,
  canSupportTop: true,
  stackable: false,
  workers: 0,
  cycle: 0,
  power: 0,

  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const ms = getMatShelfMats(THREE);
    const geos = getMatShelfGeos(THREE);
    const cfg = normalizeMaterialShelfSpec(part);

    const root = new THREE.Group();
    root.name = 'material_shelf_rack_root';

    const L = cfg.l * MM;
    const W = cfg.w * MM;
    const halfL = L * 0.5;
    const halfW = W * 0.5;
    const legW = 0.038;
    const legInsetX = Math.min(0.12, L * 0.14);
    const legInsetZ = Math.min(0.035, W * 0.12);
    const railZ = Math.max(0.08, halfW - legInsetZ);

    const addBox = (sx, sy, sz, px, py, pz, mat, parent = root) => {
      const m = new THREE.Mesh(geos.unitBox, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 1. Khung cột nhôm định hình 40×40 độc lập đứng sàn (tự chia thêm cột giữa mỗi 1.8m)
    const spanX = Math.max(0.24, L - legInsetX * 2);
    const numStands = Math.max(2, Math.ceil(spanX / 1.85) + 1);
    const standXs = [];
    for (let i = 0; i < numStands; i++) {
      standXs.push(numStands === 1 ? 0 : -spanX * 0.5 + (i / (numStands - 1)) * spanX);
    }

    const tierHeightsM = getMaterialShelfTierHeightsMm(cfg.tiers).map(z => z * MM);
    const topBarY = tierHeightsM[tierHeightsM.length - 1] + 0.22;
    const lowerDeckY = 0.78; // Mặt đỡ phụ đồng cao độ bàn/băng tải để đặt thùng dự phòng

    for (const lx of standXs) {
      for (const s of [-1, 1]) {
        const lz = s * railZ;
        // Cột đứng nhôm 40x40
        addBox(legW, topBarY - 0.02, legW, lx, (topBarY - 0.02) * 0.5 + 0.02, lz, mats.aluminum);
        // Rãnh T-slot mặt ngoài
        addBox(0.006, topBarY - 0.06, 0.003, lx, topBarY * 0.5, lz + s * (legW * 0.5 + 0.001), mats.tSlot);
        // Chân đế cao su + bóng tiếp xúc sàn
        const pad = new THREE.Mesh(geos.footPad, mats.rubberBlack);
        pad.position.set(lx, 0.009, lz);
        root.add(pad);
        const sh = new THREE.Mesh(geos.shadowDisc, mats.contactShadow);
        sh.position.set(lx, 0.002, lz);
        root.add(sh);
      }
      // Thanh giằng ngang chân dưới (16cm), tầng bàn phụ (76cm) & thanh đỉnh khung
      addBox(0.032, 0.032, railZ * 2, lx, 0.16, 0, mats.aluminum);
      addBox(0.032, 0.032, railZ * 2, lx, lowerDeckY - 0.026, 0, mats.aluminum);
      addBox(0.036, 0.036, railZ * 2 + legW, lx, topBarY, 0, mats.aluminum);
    }

    // Dầm dọc liên kết 2 sườn khung dưới & trên đỉnh
    for (const s of [-1, 1]) {
      const lz = s * railZ;
      addBox(spanX, 0.030, 0.030, 0, 0.16, lz, mats.aluminum);
      addBox(spanX, 0.032, 0.032, 0, lowerDeckY - 0.026, lz, mats.aluminum);
      addBox(spanX + legW, 0.034, 0.034, 0, topBarY, lz, mats.aluminum);
    }

    // Mặt kệ dưới (cao 0.78m — đặt hộp/thùng dự trữ hoặc dụng cụ phụ trợ)
    addBox(Math.max(0.24, L - 0.06), 0.016, Math.max(0.18, W - 0.06), 0, lowerDeckY - 0.008, 0, ms.esdLower);

    // 2. Các tầng giá liệu xanh ESD (1 tầng / 2 tầng · Chéo 13.5° / Ngang · 1 mặt / 2 mặt mái nhà)
    const isSlanted = cfg.tilt !== 'flat';
    const tiltRad = isSlanted ? 0.235 : 0; // ~13.5° cho khay trượt tới tay OP
    const boardThick = 0.018;
    const deckLen = Math.max(0.30, L - 0.04);

    for (let ti = 0; ti < tierHeightsM.length; ti++) {
      const yTier = tierHeightsM[ti];

      // Thanh ngang đỡ tầng tại các cột nhôm
      for (const lx of standXs) {
        addBox(0.028, 0.028, railZ * 2, lx, yTier - 0.036, 0, mats.aluminum);
      }

      if (cfg.faces === 2) {
        // 2 MẶT MÁI NHÀ ĐỐI XỨNG (đặt giữa 2 chuyền hoặc phục vụ cả 2 phía Trái/Phải!)
        const halfFaceW = Math.max(0.16, W * 0.495);
        if (isSlanted) {
          // Sống mái nhôm ở tâm nối 2 mái nghiêng
          const ridgeY = yTier + (halfFaceW * 0.5) * Math.sin(tiltRad) + 0.012;
          addBox(deckLen, 0.022, 0.032, 0, ridgeY, 0, mats.aluminum);
        }
        for (const s of [-1, 1]) {
          const zMid = s * (halfFaceW * 0.5 + 0.006);
          const pivot = new THREE.Group();
          pivot.position.set(0, yTier, zMid);
          pivot.rotation.x = s * tiltRad;
          root.add(pivot);

          // Tấm giá liệu xanh ESD + viền khung nhôm
          addBox(deckLen, boardThick, halfFaceW, 0, 0, 0, ms.esdGreen, pivot);
          addBox(deckLen, boardThick + 0.003, 0.016, 0, 0, s * (halfFaceW * 0.5 - 0.008), mats.aluminum, pivot);
          // Gờ nhôm chặn khay cao 3.2cm ở mép ngoài (ngăn khay trượt rơi!)
          addBox(deckLen, 0.032, 0.008, 0, boardThick * 0.5 + 0.014, s * (halfFaceW * 0.5 - 0.004), mats.aluminum, pivot);
          // Tai đỡ dưới mặt giá
          for (const lx of standXs) {
            addBox(0.026, 0.022, halfFaceW * 0.88, lx, -boardThick * 0.5 - 0.011, 0, mats.castAluminum, pivot);
          }
        }
      } else {
        // 1 MẶT ĐƠN (lắp áp ngoài lưng băng tải, nghiêng toàn bộ mặt hướng về phía OP +Z!)
        const faceW = Math.max(0.24, W - 0.02);
        const pivot = new THREE.Group();
        pivot.position.set(0, yTier, 0);
        pivot.rotation.x = tiltRad; // +Z hạ thấp về phía OP
        root.add(pivot);

        addBox(deckLen, boardThick, faceW, 0, 0, 0, ms.esdGreen, pivot);
        // Gờ nhôm chặn khay phía trước (+Z) & nẹp sau (-Z)
        addBox(deckLen, 0.034, 0.009, 0, boardThick * 0.5 + 0.015, faceW * 0.5 - 0.005, mats.aluminum, pivot);
        addBox(deckLen, 0.022, 0.009, 0, boardThick * 0.5 + 0.008, -(faceW * 0.5 - 0.005), mats.aluminum, pivot);
        for (const lx of standXs) {
          addBox(0.028, 0.024, faceW * 0.90, lx, -boardThick * 0.5 - 0.012, 0, mats.castAluminum, pivot);
        }
      }
    }

    mergeConveyorStaticMeshes(THREE, root);
    return root;
  },

  build2D(part) {
    const cfg = normalizeMaterialShelfSpec(part);
    const hl = cfg.l * 0.5;
    const hw = cfg.w * 0.5;
    const polylines = [
      { pts: [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]], closed: true }
    ];
    if (cfg.faces === 2) {
      polylines.push({ pts: [[-hl, 0], [hl, 0]], closed: false });
    }
    return { polylines, circles: [] };
  }
};
