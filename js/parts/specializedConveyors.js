// ==========================================================================
// CÁC MODULE BĂNG TẢI THAM SỐ CAO CẤP (CO GIÃN KHÔNG MÉO TỶ LỆ + CONG ĐỘNG)
// 1. pth_chain_conveyor       : Băng tải PTH 2 dải dây xích 2 bên (hở giữa)
// 2. wheel_manual_conveyor    : Băng tải bánh xe nhựa đen thủ công (KHÔNG motor)
// 3. jig_return_horiz_conveyor: Băng tải hồi Jig dọc (SMT 0.80m)
// 3b. jig_xfer_cross_conveyor : Băng tải chuyển Jig ngang 90° (SMT 0.80m)
// 4. ball_transfer_table      : Bàn băng tải bi lăn kim loại thủ công (Dài × Rộng)
// 5. curved_conveyor          : Băng tải cong tham số (chỉnh Góc 30°–180° + Bán kính + Rộng)
// ==========================================================================

import { getMechanicalMaterials } from './materials.js';
import { buildConveyorAccessoriesStandalone } from './conveyorAccessories.js';
import { mergeConveyorStaticMeshes, buildConveyorStaticAccSig } from './beltConveyor1m.js';

const MM = 0.001;

function _deckSig(part) {
  return part?.deckPos || (part?.upperDeck ? 'upper' : 'floor');
}

function addBox(THREE, group, sx, sy, sz, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function addCyl(THREE, group, r, h, x, y, z, mat, axis = 'y', segs = 14) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segs), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  else if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function buildStraightLegBays(THREE, group, Lm, railZ, hTopM, matLeg, matFoot, matCross, part = null) {
  const bayCount = Math.max(2, Math.min(12, Math.round(Lm / 1.45) + 1));
  const span = Math.max(0.28, Lm - 0.26);
  const deckPos = part?.deckPos || (part?.upperDeck ? 'upper' : 'floor');
  const isSlimAux = deckPos === 'upper' || deckPos === 'lower';
  if (isSlimAux) {
    const legTopY = Math.max(0.03, hTopM - 0.055);
    for (let i = 0; i < bayCount; i++) {
      const t = bayCount === 1 ? 0.5 : i / (bayCount - 1);
      const lx = -span * 0.5 + span * t;
      for (const side of [-1, 1]) {
        const lz = side * railZ;
        if (deckPos === 'lower') {
          const hangTopY = hTopM + 0.11;
          const hangH = Math.max(0.12, hangTopY - legTopY);
          addBox(THREE, group, 0.030, hangH, 0.026, lx, legTopY + hangH * 0.5, lz + side * 0.016, matLeg);
          addBox(THREE, group, 0.068, 0.016, 0.044, lx, hangTopY - 0.008, lz + side * 0.004, matCross);
        } else {
          const footH = Math.max(0.025, legTopY);
          addBox(THREE, group, 0.032, footH, 0.032, lx, footH * 0.5, lz, matLeg);
          addBox(THREE, group, 0.068, 0.014, 0.048, lx, 0.007, lz, matCross);
        }
      }
    }
    return;
  }
  const legH = Math.max(0.18, hTopM - 0.095);
  for (let i = 0; i < bayCount; i++) {
    const t = bayCount === 1 ? 0.5 : i / (bayCount - 1);
    const lx = -span * 0.5 + span * t;
    for (const side of [-1, 1]) {
      const lz = side * railZ;
      addCyl(THREE, group, 0.025, 0.022, lx, 0.011, lz, matFoot, 'y', 12);
      addBox(THREE, group, 0.044, legH, 0.044, lx, 0.022 + legH * 0.5, lz, matLeg);
    }
    addBox(THREE, group, 0.034, 0.036, railZ * 2, lx, 0.22, 0, matCross);
  }
}

// ==========================================================================
// 1. BĂNG TẢI PTH 2 DẢI DÂY XÍCH 2 BÊN (CO GIÃN DÀI × RỘNG)
// ==========================================================================
export const PTH_CHAIN_MODULE = {
  moduleId: 'pth_chain_conveyor',
  tplId: 'asset:CNV_PTH_CHAIN_01',
  name: 'Băng tải PTH 2 dải dây xích 2 bên',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.32, (part.w || 560) * MM);
    const Hm = Math.max(0.10, (part.h || 800) * MM);
    const railZ = Wm * 0.5 - 0.032;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats.aluminum, mats.rubberBlack, mats.galvanizedSteel, part);

    // 2 thanh ray nhôm hở giữa (để chân linh kiện cắm xuyên lỗ PTH không vướng) + rãnh T-slot
    for (const s of [-1, 1]) {
      addBox(THREE, g, Lm, 0.072, 0.056, 0, Hm - 0.054, s * railZ, mats.aluminum);
      addBox(THREE, g, Lm - 0.02, 0.012, 0.006, 0, Hm - 0.054, s * (railZ + 0.029), mats.tSlot);
      // Dải máng dẫn dây xích thép đen
      addBox(THREE, g, Lm - 0.03, 0.016, 0.026, 0, Hm - 0.010, s * (railZ - 0.020), mats.bearingCast);
    }

    // Mắt xích thép rải đều 1:1 dọc cả 2 dải xích (không bị kéo méo khi tăng chiều dài!)
    const linkGeo = new THREE.BoxGeometry(0.032, 0.012, 0.028);
    const step = 0.095;
    const nLinks = Math.max(4, Math.floor((Lm - 0.14) / step));
    const startX = -((nLinks - 1) * step) * 0.5;
    for (let i = 0; i < nLinks; i++) {
      const lx = startX + i * step;
      for (const s of [-1, 1]) {
        const m = new THREE.Mesh(linkGeo, mats.chainSteel);
        m.position.set(lx, Hm - 0.006, s * (railZ - 0.020));
        m.castShadow = true;
        g.add(m);
      }
    }

    // Trục & nhông kéo xích 2 đầu (movable: roller_group)
    const rg = new THREE.Group();
    rg.name = 'roller_group';
    for (const ex of [-Lm * 0.5 + 0.04, Lm * 0.5 - 0.04]) {
      addCyl(THREE, rg, 0.013, Wm - 0.04, ex, Hm - 0.038, 0, mats.stainless, 'z', 12);
      for (const s of [-1, 1]) {
        addCyl(THREE, rg, 0.036, 0.022, ex, Hm - 0.038, s * (railZ - 0.020), mats.galvanizedSteel, 'z', 14);
      }
    }
    g.add(rg);

    // Thanh vít me chỉnh độ rộng + tay quay mặt trước + động cơ dưới gầm
    const crankX = -Math.min(Lm * 0.36, 0.65);
    addCyl(THREE, g, 0.011, Wm - 0.02, crankX, Hm - 0.12, 0, mats.stainless, 'z', 10);
    addCyl(THREE, g, 0.042, 0.018, crankX, Hm - 0.12, Wm * 0.5 + 0.015, mats.plasticBlack, 'z', 14);

    const motX = Math.min(Lm * 0.28, 0.48);
    const isSlim = Hm < 0.20;
    addBox(THREE, g, 0.11, 0.018, railZ * 2 + 0.02, motX, isSlim ? 0.042 : Hm - 0.125, 0, mats.bearingCast);
    addCyl(THREE, g, isSlim ? 0.032 : 0.056, isSlim ? 0.14 : 0.21, motX, isSlim ? 0.032 : Hm - 0.185, 0, mats.motorBody, 'z', 16);
    const pthPart = part?.moduleId ? part : { ...part, moduleId: 'pth_chain_conveyor' };
    g.add(buildConveyorAccessoriesStandalone(THREE, pthPart));
    const cacheSig = `pth_chain|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${_deckSig(part)}|${buildConveyorStaticAccSig(pthPart, Hm < 0.45)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

// ==========================================================================
// 2. BĂNG TẢI BÁNH XE MÀU ĐEN THỦ CÔNG (KHÔNG ĐỘNG CƠ, OP ĐẨY TAY)
// ==========================================================================
export const WHEEL_MANUAL_MODULE = {
  moduleId: 'wheel_manual_conveyor',
  tplId: 'asset:CNV_WHEEL_MANUAL_01',
  name: 'Băng tải bánh xe đen thủ công (OP đẩy tay)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.32, (part.w || 560) * MM);
    const Hm = Math.max(0.10, (part.h || 800) * MM);
    const railZ = Wm * 0.5 - 0.028;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats.aluminum, mats.rubberBlack, mats.castAluminum, part);

    // 2 thanh ray U nhôm định hình song song + rãnh T-slot (hở giữa, không có motor)
    for (const s of [-1, 1]) {
      addBox(THREE, g, Lm, 0.064, 0.046, 0, Hm - 0.058, s * railZ, mats.aluminum);
      addBox(THREE, g, Lm - 0.02, 0.011, 0.005, 0, Hm - 0.058, s * (railZ + 0.024), mats.tSlot);
    }

    // Dãy bánh xe nhựa đen nhỏ (r=22mm, đỉnh ngang đúng Hm=0.80m) + trục thép sáng
    const whGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.018, 14);
    whGeo.rotateX(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.026, 8);
    hubGeo.rotateX(Math.PI / 2);
    const pitch = 0.095;
    const nWh = Math.max(4, Math.floor((Lm - 0.08) / pitch));
    const x0 = -((nWh - 1) * pitch) * 0.5;
    const whZ = railZ - 0.018;

    for (let i = 0; i < nWh; i++) {
      const wx = x0 + i * pitch;
      for (const s of [-1, 1]) {
        const w = new THREE.Mesh(whGeo, mats.plasticBlack);
        w.position.set(wx, Hm - 0.022, s * whZ);
        w.castShadow = true;
        g.add(w);
        const h = new THREE.Mesh(hubGeo, mats.stainless);
        h.position.set(wx, Hm - 0.022, s * whZ);
        g.add(h);
      }
    }
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `wheel_manual|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${_deckSig(part)}|${buildConveyorStaticAccSig(part, Hm < 0.45)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

// ==========================================================================
// 3. BĂNG TẢI HỒI JIG DỌC CHUẨN SMT (0.80m · CO GIÃN ĐỘ DÀI)
// ==========================================================================
// Mũi tên chữ V ('>') chỉ hướng dòng chảy in_1 (-X) -> out_1 (+X) dọc tâm mặt trên băng tải Jig ngang
// Dùng mats.amberTrim để gộp thẳng vào batch tĩnh qua mergeConveyorStaticMeshes (0 draw call phát sinh)
function addFlowChevrons(THREE, group, Lm, Wm, Hm, mat) {
  const count = Lm < 0.95 ? 2 : 3;
  const spanX = count === 2
    ? Math.min(Lm * 0.42, Math.max(0.18, Lm - 0.30))
    : Math.min(Lm * 0.56, Math.max(0.28, Lm - 0.38));
  const halfWingZ = Math.min(0.092, Math.max(0.048, Wm * 0.185));
  const angle = Math.PI * 0.25;
  const barW = 0.024;
  const barH = 0.007;
  const armLen = halfWingZ / Math.sin(angle) + barW * 0.35;
  const armOffsetZ = halfWingZ * 0.5 - barW * 0.14;
  const yPos = Hm - 0.004;
  const armGeo = new THREE.BoxGeometry(armLen, barH, barW);

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const cx = -spanX * 0.5 + spanX * t;
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeo, mat);
      arm.position.set(cx, yPos, side * armOffsetZ);
      arm.rotation.y = side * angle;
      if (side > 0) arm.scale.y = 0.94;
      arm.castShadow = false;
      arm.receiveShadow = true;
      group.add(arm);
    }
  }
}

export const JIG_RETURN_HORIZ_MODULE = {
  moduleId: 'jig_return_horiz_conveyor',
  tplId: 'asset:CNV_JIG_RETURN_HORIZ_01',
  name: 'Băng tải hồi Jig dọc (SMT)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.5, (part.l || 1500) * MM);
    const Wm = Math.max(0.28, (part.w || 420) * MM);
    const Hm = Math.max(0.10, (part.h || 800) * MM);
    const railZ = Wm * 0.5 - 0.024;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats.aluminum, mats.rubberBlack, mats.castAluminum, part);

    for (const s of [-1, 1]) {
      addBox(THREE, g, Lm, 0.072, 0.044, 0, Hm - 0.054, s * railZ, mats.aluminum);
      // Dải viền cam nhận diện luồng hồi Jig dọc SMT
      addBox(THREE, g, Lm - 0.04, 0.022, 0.008, 0, Hm - 0.054, s * (railZ + 0.024), mats.amberTrim);
      // Dải dây đai ESD xanh lục mảnh 2 bên mặt trên đúng cao độ Hm=0.80m
      addBox(THREE, g, Lm - 0.03, 0.014, 0.032, 0, Hm - 0.007, s * (railZ - 0.028), mats.pvcBeltGreen);
    }

    const rg = new THREE.Group();
    rg.name = 'roller_group';
    for (const ex of [-Lm * 0.5 + 0.036, Lm * 0.5 - 0.036]) {
      addCyl(THREE, rg, 0.028, Wm - 0.06, ex, Hm - 0.032, 0, mats.galvanizedSteel, 'z', 14);
    }
    g.add(rg);

    const motX = -Math.min(Lm * 0.26, 0.42);
    addBox(THREE, g, 0.12, 0.020, railZ * 2 + 0.02, motX, Hm - 0.12, 0, mats.bearingCast);
    addCyl(THREE, g, 0.048, 0.18, motX, Hm - 0.172, 0, mats.motorBody, 'z', 14);
    addFlowChevrons(THREE, g, Lm, Wm, Hm, mats.amberTrim);
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `jig_ret_h|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${_deckSig(part)}|${buildConveyorStaticAccSig(part, Hm < 0.45)}|v2dir`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

// ==========================================================================
// 3b. BĂNG TẢI CHUYỂN JIG NGANG 90° CHUẨN SMT (0.80m · KHÉP KÍN VÒNG CHỮ NHẬT)
// ==========================================================================
export const JIG_XFER_CROSS_MODULE = {
  moduleId: 'jig_xfer_cross_conveyor',
  tplId: 'asset:CNV_JIG_XFER_CROSS_01',
  name: 'Băng tải chuyển Jig ngang 90° (SMT)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.55, (part.l || 1200) * MM);
    const Wm = Math.max(0.38, (part.w || 570) * MM);
    const Hm = Math.max(0.10, (part.h || 800) * MM);
    const railZ = Wm * 0.5 - 0.026;

    buildStraightLegBays(THREE, g, Lm, railZ, Hm, mats.aluminum, mats.rubberBlack, mats.castAluminum, part);

    // 2 thanh khung nhôm song song + viền cam SMT + cụm dẫn hướng dây đai ngang 90°
    for (const s of [-1, 1]) {
      addBox(THREE, g, Lm, 0.078, 0.046, 0, Hm - 0.056, s * railZ, mats.aluminum);
      addBox(THREE, g, Lm - 0.04, 0.022, 0.008, 0, Hm - 0.056, s * (railZ + 0.025), mats.amberTrim);
      // 2 dải dây đai chuyển hướng ngang ESD xanh lục đúng cao độ Hm=0.80m
      const beltZ = s * Math.min(railZ - 0.045, Wm * 0.30);
      addBox(THREE, g, Lm - 0.04, 0.015, 0.044, 0, Hm - 0.0075, beltZ, mats.pvcBeltGreen);
      addBox(THREE, g, Lm - 0.04, 0.022, 0.054, 0, Hm - 0.026, beltZ, mats.bearingCast);
    }

    // Dãy con lăn inox chuyển tiếp 90° & 2 xi-lanh khí nén nâng cụm đai chuyển ngang
    const rg = new THREE.Group();
    rg.name = 'roller_group';
    const nRol = Math.max(3, Math.min(10, Math.round(Lm / 0.28) + 1));
    const spanX = Lm - 0.14;
    for (let i = 0; i < nRol; i++) {
      const rx = -spanX * 0.5 + (spanX * i) / (nRol - 1);
      addCyl(THREE, rg, 0.016, Wm - 0.10, rx, Hm - 0.022, 0, mats.stainless, 'z', 12);
    }
    g.add(rg);

    for (const sx of [-Lm * 0.28, Lm * 0.28]) {
      addCyl(THREE, g, 0.022, 0.13, sx, Hm - 0.145, 0, mats.stainless, 'y', 12);
      addBox(THREE, g, 0.068, 0.018, railZ * 1.9, sx, Hm - 0.10, 0, mats.bearingCast);
    }

    // Động cơ kéo đai chuyển ngang treo gọn dưới gầm
    addBox(THREE, g, 0.12, 0.020, railZ * 2 + 0.02, 0, Hm - 0.125, 0, mats.bearingCast);
    addCyl(THREE, g, 0.048, 0.18, 0, Hm - 0.178, 0, mats.motorBody, 'z', 14);
    addFlowChevrons(THREE, g, Lm, Wm, Hm, mats.amberTrim);
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `jig_xfer_x|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${_deckSig(part)}|${buildConveyorStaticAccSig(part, Hm < 0.45)}|v2dir`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

// ==========================================================================
// 4. BÀN BĂNG TẢI BI LĂN KIM LOẠI THỦ CÔNG (CHỈNH DÀI × RỘNG)
// ==========================================================================
export const BALL_TRANSFER_MODULE = {
  moduleId: 'ball_transfer_table',
  tplId: 'asset:CNV_BALL_TRANSFER_01',
  name: 'Bàn băng tải bi lăn thủ công (Ball Transfer)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const g = new THREE.Group();
    const Lm = Math.max(0.45, (part.l || 1000) * MM);
    const Wm = Math.max(0.45, (part.w || 800) * MM);
    const Hm = Math.max(0.10, (part.h || 800) * MM);
    const isUpperDeck = Boolean(part.deckPos === 'upper' || part.deckPos === 'lower' || part.upperDeck || (part.z || 0) >= 400);

    const legX = Math.max(0.16, Lm * 0.5 - 0.06);
    const legZ = Math.max(0.16, Wm * 0.5 - 0.06);
    if (isUpperDeck) {
      buildStraightLegBays(THREE, g, Lm, legZ, Hm, mats.blueSteelFrame, mats.rubberBlack, mats.castAluminum, part);
    } else {
      const legH = Math.max(0.18, Hm - 0.095);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(THREE, g, 0.026, 0.022, sx * legX, 0.011, sz * legZ, mats.rubberBlack, 'y', 12);
          addBox(THREE, g, 0.048, legH, 0.048, sx * legX, 0.022 + legH * 0.5, sz * legZ, mats.blueSteelFrame);
        }
      }
      addBox(THREE, g, legX * 2, 0.036, 0.036, 0, 0.24, -legZ, mats.blueSteelFrame);
      addBox(THREE, g, legX * 2, 0.036, 0.036, 0, 0.24, legZ, mats.blueSteelFrame);
      addBox(THREE, g, 0.036, 0.036, legZ * 2, -legX, 0.24, 0, mats.blueSteelFrame);
      addBox(THREE, g, 0.036, 0.036, legZ * 2, legX, 0.24, 0, mats.blueSteelFrame);
    }

    // Mặt bàn thép xước công nghiệp (sliderBed tông xám thép tương phản rõ với bi crôm sáng!)
    addBox(THREE, g, Lm, 0.062, Wm, 0, Hm - 0.047, 0, mats.sliderBed);
    // Viền bảo vệ quanh mép bàn
    addBox(THREE, g, Lm + 0.008, 0.024, 0.010, 0, Hm - 0.047, Wm * 0.5, mats.darkCharcoal);
    addBox(THREE, g, Lm + 0.008, 0.024, 0.010, 0, Hm - 0.047, -Wm * 0.5, mats.darkCharcoal);

    // Lưới bi cầu thép tròn r=15mm tự chia đều theo Dài × Rộng (đỉnh bi chạm đúng Hm=0.80m!)
    const pitch = 0.175;
    const nx = Math.max(2, Math.min(14, Math.floor((Lm - 0.10) / pitch) + 1));
    const nz = Math.max(2, Math.min(12, Math.floor((Wm - 0.10) / pitch) + 1));
    const spanX = nx > 1 ? Math.min(Lm - 0.14, (nx - 1) * pitch) : 0;
    const spanZ = nz > 1 ? Math.min(Wm - 0.14, (nz - 1) * pitch) : 0;

    const cupGeo = new THREE.CylinderGeometry(0.023, 0.025, 0.010, 12);
    const ballGeo = new THREE.SphereGeometry(0.015, 14, 10);

    for (let ix = 0; ix < nx; ix++) {
      const bx = nx === 1 ? 0 : -spanX * 0.5 + (spanX * ix) / (nx - 1);
      for (let iz = 0; iz < nz; iz++) {
        const bz = nz === 1 ? 0 : -spanZ * 0.5 + (spanZ * iz) / (nz - 1);
        const cup = new THREE.Mesh(cupGeo, mats.bearingCast);
        cup.position.set(bx, Hm - 0.014, bz);
        g.add(cup);
        const ball = new THREE.Mesh(ballGeo, mats.chromeBall);
        ball.position.set(bx, Hm - 0.015, bz);
        ball.castShadow = true;
        g.add(ball);
      }
    }
    g.add(buildConveyorAccessoriesStandalone(THREE, part));
    const cacheSig = `ball_table|${Math.round(Lm * 1000)}|${Math.round(Wm * 1000)}|${Math.round(Hm * 1000)}|${isUpperDeck ? 'up' : 'fl'}|${_deckSig(part)}|${buildConveyorStaticAccSig(part, Hm < 0.45)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

// ==========================================================================
// 5. BĂNG TẢI CONG THAM SỐ (ĐIỀU CHỈNH GÓC 30°–180° + BÁN KÍNH + BỀ RỘNG)
// ==========================================================================
/**
 * Tính toán hình học chuẩn (tâm cung, bán kính trong/ngoài, bounding box, cổng in_1/out_1, waypoints)
 * cho băng tải cong ở MỌI góc cong (30°..180°), bán kính tim R (0.45..2.5m), rộng băng W (0.30..1.2m).
 *
 * Quy ước gốc cục bộ (Bottom-Center):
 * - Cung quét từ góc a0 = -PI/2 (tại đỉnh -Z, hướng vào +X) theo chiều kim đồng hồ tới a1 = -PI/2 + thetaRad.
 * - Mọi tọa độ được tự động dịch về tâm hình học (cx, cz) = (0, 0) của hộp bao để gốc đặt chuẩn tại Bottom-Center!
 */
export function computeCurvedConveyorSpec(part) {
  const is180Default = String(part?.assetId || '') === 'CNV_CURVE_180_01';
  const angleDeg = Math.max(30, Math.min(180, Number(part?.curveAngleDeg ?? (is180Default ? 180 : 90))));
  const beltW = Math.max(0.30, Math.min(1.20, Number(part?.curveBeltWidthM ?? ((part?.w && !part?.curveRadiusM && !is180Default ? 0.56 : 0.54)))));
  const defaultR = is180Default ? 0.52 : 0.72;
  const radiusM = Math.max(beltW * 0.5 + 0.16, Math.min(2.60, Number(part?.curveRadiusM ?? defaultR)));
  const hM = Math.max(0.45, (part?.h || 800) * MM);

  const rIn = Math.max(0.12, radiusM - beltW * 0.5);
  const rOut = radiusM + beltW * 0.5;
  const theta = (angleDeg * Math.PI) / 180;
  const a0 = -Math.PI / 2;
  const a1 = a0 + theta;

  // Lấy mẫu biên ngoài & trong để tìm hộp bao chính xác (dịch tâm về 0,0)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const steps = Math.max(12, Math.round(angleDeg / 5));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (const r of [rIn - 0.04, rOut + 0.04]) {
      const px = r * ca;
      const pz = r * sa;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const sizeX = Math.max(0.45, maxX - minX);
  const sizeZ = Math.max(0.45, maxZ - minZ);

  // Tâm cung trong hệ tọa độ đã căn giữa
  const pivotX = -cx;
  const pivotZ = -cz;

  // Waypoints đường chạy sản phẩm dọc tim băng tải (từ a0 -> a1)
  const wpCount = Math.max(5, Math.round(angleDeg / 18) + 1);
  const waypoints = [];
  for (let i = 0; i < wpCount; i++) {
    const a = a0 + (theta * i) / (wpCount - 1);
    waypoints.push([
      Number((pivotX + radiusM * Math.cos(a)).toFixed(4)),
      Number(hM.toFixed(4)),
      Number((pivotZ + radiusM * Math.sin(a)).toFixed(4))
    ]);
  }

  // Vector tiếp tuyến tại đầu vào (a0) và đầu ra (a1): tangent(a) = (-sin(a), cos(a))
  // Cổng vào in_1 hướng RA NGOÀI (ngược chiều chạy = -tangent(a0))
  const inDirX = Math.sin(a0);   // = -1
  const inDirZ = -Math.cos(a0);  // = 0
  // Cổng ra out_1 hướng RA NGOÀI (cùng chiều chạy = +tangent(a1))
  const outDirX = -Math.sin(a1);
  const outDirZ = Math.cos(a1);

  const inPort = {
    id: 'in_1',
    type: 'inlet',
    pos_m: waypoints[0],
    dir: [Number(inDirX.toFixed(4)), 0, Number(inDirZ.toFixed(4))]
  };
  const outPort = {
    id: 'out_1',
    type: 'outlet',
    pos_m: waypoints[waypoints.length - 1],
    dir: [Number(outDirX.toFixed(4)), 0, Number(outDirZ.toFixed(4))]
  };

  return {
    angleDeg,
    theta,
    a0,
    a1,
    radiusM,
    beltW,
    rIn,
    rOut,
    hM,
    pivotX,
    pivotZ,
    sizeX,
    sizeZ,
    arcLengthM: radiusM * theta,
    waypoints,
    snapPorts: [inPort, outPort]
  };
}

function makeArcExtrudeMesh(THREE, rInner, rOuter, a0, a1, height, yBottom, segs, mat) {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
    const x = rOuter * Math.cos(a);
    const y = -rOuter * Math.sin(a); // Shape Y -> -Z after rotateX(-PI/2)
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / segs;
    const x = rInner * Math.cos(a);
    const y = -rInner * Math.sin(a);
    shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = yBottom;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export const CURVED_CONVEYOR_MODULE = {
  moduleId: 'curved_conveyor',
  tplId: 'asset:CNV_CURVE_90_01',
  name: 'Băng tải cong tham số (30°–180°)',
  build3D(THREE, part) {
    const mats = getMechanicalMaterials(THREE);
    const spec = computeCurvedConveyorSpec(part);
    const g = new THREE.Group();
    const arcGroup = new THREE.Group();
    arcGroup.position.set(spec.pivotX, 0, spec.pivotZ);
    g.add(arcGroup);

    const segs = Math.max(14, Math.round(spec.angleDeg / 4));
    const railThk = 0.036;

    // 1. Thân máng khung nhôm cong uốn liền mạch
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rOut + railThk, spec.a0, spec.a1, 0.088, spec.hM - 0.104, segs, mats.aluminum));
    // 2. Dải băng PVC xanh ngọc cong mặt trên đúng cao độ spec.hM
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn, spec.rOut, spec.a0, spec.a1, 0.018, spec.hM - 0.018, segs, mats.pvcBeltGreen));
    // 3. Viền inox chắn dẫn hướng mép ngoài & mép trong
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rOut, spec.rOut + railThk, spec.a0, spec.a1, 0.036, spec.hM - 0.018, segs, mats.galvanizedSteel));
    arcGroup.add(makeArcExtrudeMesh(THREE, spec.rIn - railThk, spec.rIn, spec.a0, spec.a1, 0.030, spec.hM - 0.018, segs, mats.galvanizedSteel));

    // 4. Lô côn dẫn hướng 2 đầu vào / ra
    for (const ang of [spec.a0, spec.a1]) {
      const rMid = spec.radiusM;
      const rx = rMid * Math.cos(ang);
      const rz = rMid * Math.sin(ang);
      const rol = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, spec.beltW, 14), mats.stainless);
      // Trục lô hướng theo bán kính (cos(ang), 0, sin(ang))
      rol.rotation.z = Math.PI / 2;
      rol.rotation.y = -ang;
      rol.position.set(rx, spec.hM - 0.030, rz);
      rol.castShadow = true;
      arcGroup.add(rol);
    }

    // 5. Chân khung tăng chỉnh phân bố đều theo góc cong
    const nLegPairs = Math.max(2, Math.min(6, Math.round(spec.angleDeg / 45) + 1));
    const legH = Math.max(0.18, spec.hM - 0.104);
    for (let i = 0; i < nLegPairs; i++) {
      const t = nLegPairs === 1 ? 0.5 : (0.06 + (0.88 * i) / (nLegPairs - 1));
      const a = spec.a0 + spec.theta * t;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (const rl of [spec.rIn - 0.01, spec.rOut + 0.01]) {
        const lx = rl * ca;
        const lz = rl * sa;
        addCyl(THREE, arcGroup, 0.024, 0.022, lx, 0.011, lz, mats.rubberBlack, 'y', 12);
        addCyl(THREE, arcGroup, 0.022, legH, lx, 0.022 + legH * 0.5, lz, mats.aluminum, 'y', 12);
      }
      // Thanh giằng ngang nối cặp chân theo bán kính
      const tieLen = (spec.rOut - spec.rIn) + 0.02;
      const tie = new THREE.Mesh(new THREE.BoxGeometry(tieLen, 0.032, 0.032), mats.castAluminum);
      tie.position.set(spec.radiusM * ca, 0.24, spec.radiusM * sa);
      tie.rotation.y = -a;
      arcGroup.add(tie);
    }

    // 6. Động cơ giảm tốc treo gọn dưới cung giữa
    const midA = spec.a0 + spec.theta * 0.5;
    addCyl(THREE, arcGroup, 0.056, 0.20, spec.radiusM * Math.cos(midA), spec.hM - 0.18, spec.radiusM * Math.sin(midA), mats.motorBody, 'y', 14);
    const cacheSig = `curved_conv|${spec.angleDeg.toFixed(2)}|${spec.radiusM.toFixed(4)}|${spec.beltW.toFixed(4)}|${spec.hM.toFixed(4)}`;
    mergeConveyorStaticMeshes(THREE, g, cacheSig);
    return g;
  }
};

export const SPECIALIZED_CONVEYOR_MODULES = [
  PTH_CHAIN_MODULE,
  WHEEL_MANUAL_MODULE,
  JIG_RETURN_HORIZ_MODULE,
  JIG_XFER_CROSS_MODULE,
  BALL_TRANSFER_MODULE,
  CURVED_CONVEYOR_MODULE
];
