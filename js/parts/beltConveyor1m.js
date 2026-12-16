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
  buildConveyorAccessories3D,
  buildConveyorAccessories2D
} from './conveyorAccessories.js';

const MM = 0.001;

// Cache các BufferGeometry chi tiết cố định (bánh răng/cánh tản nhiệt/gối bi) để đặt 100 băng tải vẫn siêu nhẹ
const _geoCache = new WeakMap();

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
 * Không bị méo bán kính lô khi kéo dài L từ 0.5m lên 15m!
 */
function buildContinuousBeltGeometry(THREE, spanCentersM, drumRadiusM, beltWidthM, thicknessM = 0.006) {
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
  return geo;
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
    const deckPos = part.deckPos || (part.upperDeck ? 'upper' : 'floor');
    const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
    const H = isSlimAux
      ? Math.max(0.09, (part.h || 110) * MM)
      : Math.max(0.20, (part.h || 800) * MM);
    const isLowReturn = !isSlimAux && (H < 0.45 || part.assetId === 'CNV_JIG_RETURN_01' || Boolean(part.traits?.is_return_conveyor));
    const isCompact = isLowReturn || isSlimAux;

    // Thông số cơ khí cố định chuẩn công nghiệp (KHÔNG bị kéo giãn khi tăng L!)
    const drumR = isSlimAux ? 0.020 : isLowReturn ? 0.026 : 0.048;    // Lô chủ/bị động nhỏ gọn cho tầng phụ ±11cm
    const beltThick = isSlimAux ? 0.004 : isLowReturn ? 0.005 : 0.006;
    const drumY = H - (drumR + beltThick);        // Tâm trục hai tang trống -> đỉnh băng đúng cao độ H
    const endMargin = isSlimAux ? 0.036 : isLowReturn ? 0.042 : 0.062;
    const drumSpan = Math.max(0.20, L - endMargin * 2);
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

    // ======================================================================
    // 1. DẢI BĂNG TẢI PVC XANH NGỌC ÔM TRÒN 2 LÔ + VẠCH CHIA Ô (30cm) + TẤM TRƯỢT INOX ĐỠ BĂNG
    // ======================================================================
    const beltGeo = buildContinuousBeltGeometry(THREE, drumSpan, drumR, beltW, beltThick);
    const beltMesh = new THREE.Mesh(beltGeo, mats.pvcBeltGreen);
    beltMesh.position.set(0, drumY, 0);
    root.add(beltMesh);

    // Vạch kẻ ngang chia ô trên mặt băng (mỗi ô mặc định 30cm = 0.30m)
    const pitchCm = Math.max(10, Math.min(200, Number(part.pitchCm) || Number(part.traits?.conveyor_path?.pitch_cm) || 30));
    const pitchM = pitchCm * 0.01;
    const markSpan = Math.max(0.16, drumSpan - 0.015);
    const markHalf = markSpan * 0.5;
    const markCount = Math.ceil(markSpan / pitchM) + 2;
    const markMat = isLowReturn ? mats.pitchMarkReturn : mats.pitchMarkWhite;
    const pitchMarksGrp = new THREE.Group();
    pitchMarksGrp.name = 'belt_pitch_marks';
    pitchMarksGrp.userData = { pitchM, halfSpan: markHalf, beltY: H + 0.0014, markMat };
    for (let i = 0; i < markCount; i++) {
      const mx = -markHalf + i * pitchM;
      const bar = new THREE.Mesh(geos.unitBox, markMat);
      bar.scale.set(0.0055, 0.0018, Math.max(0.06, beltW - 0.056));
      bar.position.set(mx, H + 0.0014, 0);
      bar.visible = mx >= -markHalf && mx <= markHalf;
      bar.castShadow = false;
      bar.receiveShadow = false;
      pitchMarksGrp.add(bar);
    }
    root.add(pitchMarksGrp);

    // Tấm thép phẳng đỡ mặt băng trên (Slider Bed)
    addBox(drumSpan - 0.02, 0.008, beltW + 0.012, 0, drumY + drumR - 0.005, 0, mats.sliderBed);

    // ======================================================================
    // 2. KHUNG SƯỜN NHÔM ĐỊNH HÌNH 40×80 (CÓ RÃNH ÂM T-SLOT CHẠY DỌC ĐOẠN GIỮA)
    // ======================================================================
    const sideFrameLen = Math.max(0.16, drumSpan - 0.06);
    for (const side of [-1, 1]) {
      const fz = side * railZ;
      // Thân nhôm 40x80 chính
      addBox(sideFrameLen, frameProfileH, frameProfileT, 0, drumY, fz, mats.aluminum);
      // 2 đường rãnh chữ T âm màu tối chạy suốt mặt ngoài khung nhôm (đặc trưng nhôm định hình!)
      const slotZ = fz + side * (frameProfileT * 0.5 + 0.001);
      addBox(sideFrameLen - 0.01, 0.007, 0.003, 0, drumY + 0.019, slotZ, mats.tSlot);
      addBox(sideFrameLen - 0.01, 0.007, 0.003, 0, drumY - 0.019, slotZ, mats.tSlot);
    }

    // Dầm ngang liên kết bụng khung (tự rải thêm mỗi 1.2m khi băng tải kéo dài)
    const crossCount = Math.max(2, Math.floor(drumSpan / 1.1) + 1);
    for (let i = 0; i < crossCount; i++) {
      const tx = crossCount === 1 ? 0 : -halfSpan * 0.72 + (i / (crossCount - 1)) * (drumSpan * 0.72);
      addBox(0.036, 0.036, W - frameProfileT * 2, tx, drumY - 0.015, 0, mats.castAluminum);
      // Con lăn đỡ nhánh băng hồi bên dưới cho các băng tải dài > 1.8m
      if (L >= 1.8 && i > 0 && i < crossCount - 1) {
        addCylZ(0.018, beltW + 0.01, tx, drumY - drumR - 0.016, 0, mats.galvanizedSteel);
      }
    }

    // ======================================================================
    // 3. ĐẦU BỊ ĐỘNG / ĐẦU CĂNG BĂNG (TRÁI -X: CỐ ĐỊNH TỶ LỆ CƠ KHÍ 1:1)
    // ======================================================================
    // Lô bị động thép mạ kẽm sáng + trục xuyên tâm
    addCylZ(drumR - 0.001, beltW + 0.016, -halfSpan, drumY, 0, mats.stainless);
    addCylZ(0.014, W + 0.036, -halfSpan, drumY, 0, mats.stainless);

    for (const side of [-1, 1]) {
      const fz = side * railZ;
      const outerZ = fz + side * (frameProfileT * 0.5 + 0.008);
      // Má thép đầu hồi + Rãnh trượt tăng đơ căng băng
      addBox(0.115, 0.094, 0.012, -halfSpan + 0.01, drumY, outerZ, mats.castAluminum);
      addBox(0.056, 0.026, 0.016, -halfSpan + 0.006, drumY, outerZ + side * 0.005, mats.tSlot);
      // Gối đỡ bi trượt căng băng + Vít me M12 thò ra đầu trái
      addBox(0.044, 0.052, 0.022, -halfSpan, drumY, outerZ + side * 0.011, mats.bearingCast);
      addCylX(0.006, 0.055, -halfSpan - 0.042, drumY, outerZ + side * 0.008, mats.stainless);
      // Ê-cu lục giác khóa tăng đơ
      const nut = new THREE.Mesh(geos.hexNut, mats.galvanizedSteel);
      nut.rotation.z = Math.PI / 2;
      nut.position.set(-halfSpan - 0.054, drumY, outerZ + side * 0.008);
      root.add(nut);
    }

    // ======================================================================
    // 4. ĐẦU CHỦ ĐỘNG & CỤM ĐỘNG CƠ GIẢM TỐC (PHẢI +X: CỐ ĐỊNH TỶ LỆ CƠ KHÍ 1:1)
    // ======================================================================
    // Lô chủ động bọc cao su nhám đen bám băng + trục thép (gắn node roller_group để mô phỏng quay quanh đúng tâm trục)
    const rollerGroup = new THREE.Group();
    rollerGroup.name = 'roller_group';
    rollerGroup.userData.localAxlePivot = true;
    rollerGroup.position.set(halfSpan, drumY, 0);
    root.add(rollerGroup);
    addCylZ(drumR - 0.0005, beltW + 0.014, 0, 0, 0, mats.rubberBlack, rollerGroup);
    addCylZ(0.016, W + 0.055, 0, 0, 0, mats.stainless, rollerGroup);

    for (const side of [-1, 1]) {
      const fz = side * railZ;
      const outerZ = fz + side * (frameProfileT * 0.5 + 0.008);
      // Bích thép đầu chủ động
      addBox(0.115, 0.096, 0.012, halfSpan - 0.01, drumY, outerZ, mats.castAluminum);
      // Gối đỡ vòng bi mặt bích thoi UCFL204 + 2 đầu bu-lông lục giác
      addBox(0.052, 0.088, 0.022, halfSpan, drumY, outerZ + side * 0.012, mats.bearingCast);
      addCylZ(0.020, 0.028, halfSpan, drumY, outerZ + side * 0.014, mats.bearingCast);
      for (const by of [-0.032, 0.032]) {
        const bh = new THREE.Mesh(geos.boltHead, mats.stainless);
        bh.position.set(halfSpan, drumY + by, outerZ + side * 0.025);
        root.add(bh);
      }
    }

    // --- CỤM ĐỘNG CƠ GIẢM TỐC GẮN DƯỚI GẦM BĂNG TẢI (ĐÚNG THỰC TẾ NHÀ XƯỞNG) ---
    const motorUnderX = halfSpan - (isCompact ? 0.13 : 0.22);
    const motorUnderY = isSlimAux
      ? Math.max(0.028, drumY - 0.050)
      : isLowReturn
        ? drumY - 0.055
        : Math.max(0.18, drumY - drumR - 0.105);
    const motorGrp = new THREE.Group();
    motorGrp.position.set(motorUnderX, motorUnderY, 0);
    if (isSlimAux) motorGrp.scale.setScalar(0.44);
    else if (isLowReturn) motorGrp.scale.setScalar(0.55);
    root.add(motorGrp);

    // Giá treo thép mạ kẽm bắt motor vào sườn dưới (-Z/+Z)
    addBox(0.110, 0.055, Math.max(0.14, railZ * 2 - frameProfileT) * 0.72, 0, 0.058, 0, mats.galvanizedSteel, motorGrp);
    // Hộp số giảm tốc trục vuông góc nằm dưới gầm
    addBox(0.108, 0.104, 0.104, 0.032, 0, -0.025, mats.gearbox, motorGrp);
    addCylZ(0.026, 0.125, 0.032, 0, -0.025, mats.castAluminum, motorGrp);
    // Mặt bích + thân động cơ điện AC nằm ngang dọc dưới gầm
    addCylX(0.056, 0.014, -0.028, 0, 0.015, mats.castAluminum, motorGrp);
    const mCenterX = -0.115;
    addCylX(0.052, 0.160, mCenterX, 0, 0.015, mats.motorBody, motorGrp);
    for (let f = 0; f < 10; f++) {
      const ang = (f / 10) * Math.PI * 2;
      const fy = Math.sin(ang) * 0.053;
      const fz = 0.015 + Math.cos(ang) * 0.053;
      const fin = addBox(0.132, 0.004, 0.010, mCenterX + 0.004, fy, fz, mats.motorBody, motorGrp);
      fin.rotation.x = -ang;
    }
    addCylX(0.055, 0.044, mCenterX - 0.095, 0, 0.015, mats.bearingCast, motorGrp);
    addBox(0.060, 0.030, 0.056, mCenterX + 0.01, -0.052, 0.015, mats.motorBody, motorGrp);

    // Hộp che dây đai truyền động từ gầm lên trục rulo chủ động (+X)
    if (!isCompact) {
      const beltCoverZ = -Math.max(0.08, railZ - frameProfileT * 0.75);
      const dxBelt = halfSpan - motorUnderX;
      const dyBelt = drumY - motorUnderY;
      const beltSpan = Math.hypot(dxBelt, dyBelt);
      const beltGuard = addBox(beltSpan + 0.055, 0.054, 0.028, (halfSpan + motorUnderX) * 0.5, (drumY + motorUnderY) * 0.5, beltCoverZ, mats.darkCharcoal);
      beltGuard.rotation.z = Math.atan2(dyBelt, dxBelt);
    }

    // --- HỘP Ổ CẮM TĨNH ĐIỆN MÀU VÀNG TREO DƯỚI GẦM DỌC SƯỜN BĂNG TẢI ---
    if (!isCompact) {
      const boxInterval = 1.5;
      const nBoxes = Math.max(1, Math.floor((L - 0.4) / boxInterval));
      const esdBoxY = drumY - frameProfileH * 0.5 - 0.026;
      for (let bi = 0; bi < nBoxes; bi++) {
        const bx = nBoxes === 1 ? 0 : -halfSpan + 0.45 + (bi * (L - 0.90)) / Math.max(1, nBoxes - 1);
        for (const zSide of [-1, 1]) {
          addBox(0.115, 0.048, 0.046, bx, esdBoxY, zSide * (railZ - 0.018), mats.safetyYellow);
          addCylZ(0.008, 0.008, bx - 0.028, esdBoxY, zSide * (railZ + 0.008), mats.startGreen);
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
      const guideRailLen = Math.max(0.24, L - 0.08);
      const guideY = H + 0.046;
      const guideInnerZ = beltW * 0.5 + 0.008;

      for (const side of activeGuideSides) {
        addCylX(0.006, guideRailLen, 0, guideY, side * guideInnerZ, mats.stainless);
      }

      const clampPairs = Math.max(2, Math.round(guideRailLen / 0.72) + 1);
      for (let i = 0; i < clampPairs; i++) {
        const cx = clampPairs === 1
          ? 0
          : -guideRailLen * 0.42 + (i / (clampPairs - 1)) * (guideRailLen * 0.84);
        if (Math.abs(cx - halfSpan) < 0.14) continue;

        for (const side of activeGuideSides) {
          const fz = side * (railZ + frameProfileT * 0.5);
          addBox(0.028, 0.038, 0.024, cx, drumY + 0.01, fz + side * 0.012, mats.plasticBlack);
          const rodH = guideY - drumY + 0.02;
          const rod = new THREE.Mesh(geos.unitCylX, mats.stainless);
          rod.scale.set(0.010, rodH, 0.010);
          rod.position.set(cx, drumY + rodH * 0.5 - 0.005, fz + side * 0.014);
          root.add(rod);
          const armSpan = Math.abs(fz + side * 0.014 - side * guideInnerZ);
          addCylZ(0.005, armSpan + 0.015, cx, guideY, (fz + side * 0.014 + side * guideInnerZ) * 0.5, mats.stainless);
          const knob = new THREE.Mesh(geos.starKnob, mats.plasticBlack);
          knob.position.set(cx, drumY + 0.012, fz + side * 0.028);
          root.add(knob);
        }
      }
    }

    // ======================================================================
    // 6. HỆ CHÂN ĐỠ KHUNG NHÔM CHỮ H HOẶC NGÀM KẸP / PAT TREO GỌN (BĂNG PHỤ TRÊN +11CM / DƯỚI -11CM)
    // ======================================================================
    const legTopY = drumY - frameProfileH * 0.5;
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
            const hangH = Math.max(0.12, hangTopY - legTopY);
            addBox(0.030, hangH, 0.026, lx, legTopY + hangH * 0.5, lz + side * 0.016, mats.aluminum);
            addBox(0.068, 0.016, 0.044, lx, hangTopY - 0.008, lz + side * 0.004, mats.castAluminum);
          } else {
            // Chân kẹp thấp gọn (~6cm) kê khít lên mặt sườn băng tải chính bên dưới (đủ chỗ động cơ dưới gầm!)
            const footH = Math.max(0.025, legTopY);
            addBox(0.032, footH, 0.032, lx, footH * 0.5, lz, mats.aluminum);
            addBox(0.068, 0.014, 0.048, lx, 0.007, lz, mats.castAluminum);
          }
        }
      }
    } else if (legTopY > 0.06) {
      const footStemH = Math.min(0.068, legTopY * 0.32);
      const postH = Math.max(0.04, legTopY - footStemH);
      const legW = isLowReturn ? 0.030 : 0.040; // Nhôm vuông 40x40mm (30x30 cho băng dưới)

      // Khoảng lùi chân đầu tiên & tự động thêm chân giữa mỗi ~1.85m khi băng tải dài!
      const legInset = Math.min(0.20, L * 0.20);
      const legSpan = Math.max(0.12, L - legInset * 2);
      const numStands = Math.max(2, Math.ceil(legSpan / 1.85) + 1);

      for (let s = 0; s < numStands; s++) {
        const lx = numStands === 1 ? 0 : -legSpan * 0.5 + (s / (numStands - 1)) * legSpan;

        for (const side of [-1, 1]) {
          const lz = side * railZ;
          // Cột đứng nhôm 40x40
          addBox(legW, postH, legW, lx, footStemH + postH * 0.5, lz, mats.aluminum);
          // Rãnh T-slot mặt ngoài chân nhôm
          addBox(0.006, postH - 0.02, 0.003, lx, footStemH + postH * 0.5, lz + side * (legW * 0.5 + 0.001), mats.tSlot);
          // Ke góc tam giác nhôm đúc liên kết chân với dầm sườn trên
          addBox(0.076, 0.056, 0.032, lx, legTopY - 0.028, lz, mats.castAluminum);

          // Ty ren tăng chỉnh Inox M16 + Đai ốc hãm + Bát đế cao su đen chống trượt
          const stem = new THREE.Mesh(geos.threadStem, mats.stainless);
          stem.scale.set(1, footStemH, 1);
          stem.position.set(lx, footStemH * 0.5, lz);
          root.add(stem);

          const lockNut = new THREE.Mesh(geos.hexNut, mats.galvanizedSteel);
          lockNut.position.set(lx, footStemH - 0.008, lz);
          root.add(lockNut);

          const pad = new THREE.Mesh(geos.footPad, mats.rubberBlack);
          pad.position.set(lx, 0.009, lz);
          root.add(pad);

          // Bóng tiếp xúc mềm ngay dưới chân đế giúp băng tải bám chắc mặt sàn
          const sh = new THREE.Mesh(geos.shadowDisc, mats.contactShadow);
          sh.position.set(lx, 0.002, lz);
          root.add(sh);
        }

        // Thanh giằng ngang chữ H liên kết 2 chân trái-phải
        const tieY = Math.min(footStemH + 0.15, footStemH + postH * 0.35);
        addBox(0.036, 0.036, W - legW * 2, lx, tieY, 0, mats.aluminum);
        // Thêm thanh giằng trên nếu băng tải cao > 0.9m
        if (postH > 0.72) {
          addBox(0.036, 0.036, W - legW * 2, lx, legTopY - 0.06, 0, mats.castAluminum);
        }
      }
    }

    // ======================================================================
    // 7. CÁC PHỤ KIỆN LẮP KÈM (THÁI BẢN, RÃNH 10CM, ĐÈN, SOP, VÍT, HỘP ESD, KHAY, NÚT START)
    // ======================================================================
    buildConveyorAccessories3D(THREE, part, acc, { addBox, addCylX, addCylZ, root, geos, hasOwnGuide: true });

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
