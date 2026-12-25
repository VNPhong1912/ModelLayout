// ==========================================================================
// Kho Vật Liệu Cơ Khí PBR Dùng Chung Cho Các Module Dụng Cụ Rời (Tối ưu i5)
// Tạo 1 lần duy nhất và tái sử dụng cho mọi khối thiết bị, không sinh rác GPU
// ==========================================================================

import { getStudioPbrTextures } from '../view3d/pbrStudioTextures.js';

const _cache = new WeakMap(); // THREE -> Map<name, Material>

export function getMechanicalMaterials(THREE) {
  let pool = _cache.get(THREE);
  if (pool) return pool;

  const pbr = getStudioPbrTextures(THREE);
  const brushedRoughMap = pbr.brushedRoughMap || null;
  const brushedBumpMap = pbr.brushedBumpMap || null;
  const powderRoughMap = pbr.powderRoughMap || null;
  const powderBumpMap = pbr.powderBumpMap || null;
  const esdBeltColorMap = pbr.esdBeltColorMap || null;
  const esdBeltBumpMap = pbr.esdBeltBumpMap || null;

  const powderCoatMaps = {
    ...(powderRoughMap ? { roughnessMap: powderRoughMap } : {}),
    ...(powderBumpMap ? { bumpMap: powderBumpMap, bumpScale: 0.0025 } : {})
  };

  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      metalness,
      roughness,
      envMapIntensity: metalness >= 0.5 ? 1.12 : 0.78,
      ...extra
    });

  pool = {
    // Khung nhôm định hình Anodized bạc xước mịn (40x40, 40x80) kèm rãnh phay & vân xước thật
    aluminum: std('#dce4ee', 0.84, 0.24, {
      envMapIntensity: 1.20,
      ...(brushedRoughMap ? { roughnessMap: brushedRoughMap } : {}),
      ...(brushedBumpMap ? { bumpMap: brushedBumpMap, bumpScale: 0.004 } : {})
    }),
    // Ke góc nhôm đúc & bích gá
    castAluminum: std('#a2b0c2', 0.74, 0.32, brushedRoughMap ? { roughnessMap: brushedRoughMap } : {}),
    // Rãnh âm chữ T (T-Slot) trên thân nhôm định hình
    tSlot: std('#18202c', 0.48, 0.58),
    // Trục thép tiện / Thanh dẫn hướng Inox 304 sáng bóng
    stainless: std('#f1f5f9', 0.94, 0.13, {
      envMapIntensity: 1.32,
      ...(brushedRoughMap ? { roughnessMap: brushedRoughMap } : {})
    }),
    // Bu-lông, ốc mạ kẽm & tấm gá thép dày
    galvanizedSteel: std('#bac6d4', 0.82, 0.26, brushedRoughMap ? { roughnessMap: brushedRoughMap } : {}),
    // Vỏ động cơ giảm tốc sơn tĩnh điện xanh-xám công nghiệp (Powder-Coat micro-grain)
    motorBody: std('#223347', 0.42, 0.38, powderCoatMaps),
    // Hộp giảm tốc nhôm đúc sơn xám đậm
    gearbox: std('#3b495c', 0.58, 0.33, powderCoatMaps),
    // Gối đỡ vòng bi gang đúc (UCFL / UCP Bearing Housing)
    bearingCast: std('#1b2430', 0.52, 0.48, powderCoatMaps),
    // Dải băng tải PVC xanh lục công nghiệp đậm sắc nét chuẩn phòng sạch (tách nổi rõ với sàn & khung nhôm)
    pvcBeltGreen: std('#0b6245', 0.04, 0.56, {
      envMapIntensity: 0.26,
      ...(esdBeltColorMap ? { map: esdBeltColorMap } : {}),
      ...(esdBeltBumpMap ? { bumpMap: esdBeltBumpMap, bumpScale: 0.0025 } : {})
    }),
    // Vạch chia ô 30cm mảnh dịu, tương phản thấp (tự làm mờ thêm khi chạy nhanh để tuyệt đối không rối mắt)
    pitchMarkWhite: std('#1e8e67', 0.02, 0.56, {
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      envMapIntensity: 0.22
    }),
    pitchMarkReturn: std('#d4b852', 0.02, 0.56, {
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      envMapIntensity: 0.22
    }),
    // Tấm trượt đỡ mặt băng bằng inox dưới dây belt
    sliderBed: std('#94a3b8', 0.78, 0.28, brushedRoughMap ? { roughnessMap: brushedRoughMap } : {}),
    // Cao su đen bọc lô chủ động & Đế chân tăng chỉnh chống rung
    rubberBlack: std('#17191d', 0.04, 0.86, { envMapIntensity: 0.25 }),
    // Nhựa kỹ thuật Polyamide đen (tay vặn hoa khế, kẹp thanh dẫn hướng, bánh xe trượt đen)
    plasticBlack: std('#1f242b', 0.08, 0.50),
    // Vỏ che dây đai / thép sơn tĩnh điện xám than đậm
    darkCharcoal: std('#272e3a', 0.36, 0.46, powderCoatMaps),
    // Xích thép công nghiệp & rãnh trượt thép tôi
    chainSteel: std('#3f4958', 0.78, 0.34),
    // Khung thép sơn tĩnh điện xanh dương công nghiệp (bàn bi lăn)
    blueSteelFrame: std('#1d4ed8', 0.32, 0.36),
    // Viền cam nhận diện băng tải hồi Jig ngang chuẩn SMT
    amberTrim: std('#f59e0b', 0.22, 0.34),
    // Bi cầu thép mạ crôm sáng bóng (bàn bi lăn)
    chromeBall: std('#e2e8f0', 0.96, 0.10),
    // Hộp nút dừng khẩn cấp màu vàng an toàn
    safetyYellow: std('#eab308', 0.12, 0.34, { envMapIntensity: 0.82 }),
    // Nút nấm E-Stop đỏ & Đèn/Nút nhấn xanh
    estopRed: std('#dc2626', 0.12, 0.32),
    startGreen: std('#16a34a', 0.12, 0.32),
    // Bóng tiếp xúc mềm dưới chân đế (Contact Shadow không tốn ShadowMap)
    contactShadow: new THREE.MeshBasicMaterial({
      color: 0x030712,
      transparent: true,
      opacity: 0.32,
      depthWrite: false
    })
  };

  for (const mat of Object.values(pool)) {
    if (!mat) continue;
    mat.userData = mat.userData || {};
    mat.userData._sharedCached = true;
    for (const tk of ['map', 'roughnessMap', 'normalMap', 'bumpMap']) {
      if (mat[tk]) {
        mat[tk].userData = mat[tk].userData || {};
        mat[tk].userData._sharedCached = true;
      }
    }
  }

  _cache.set(THREE, pool);
  return pool;
}
