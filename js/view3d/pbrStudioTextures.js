// ==========================================================================
// Wave 19 (Đợt 1) — Thư Viện Texture PBR Công Nghiệp & Decal Dùng Chung
// Nướng 1 lần duy nhất trên Canvas (tốn < 3 MB VRAM, 0% tăng đa giác cho i5!):
// 1. Nhôm định hình Anodized xước mịn + Sơn tĩnh điện Powder-Coat micro-bump
// 2. Băng tải PVC/ESD vân nhám mờ chống trượt
// 3. Tường Panel phòng sạch EPS (khe ghép đứng 1.2m + bóng chân tường AO)
// 4. Bảng SOP hướng dẫn lắp ráp có sơ đồ thật (thay ô trắng trống)
// 5. Vải đồng phục ESD phòng sạch kẻ caro xanh
// 6. Bo mạch nguồn PCB xanh (đường mạch vàng, tụ, IC, silkscreen) & Carton tem nhãn
// 7. Quầng sáng mềm (Soft Volumetric Glow Halo) cho đèn LED, Andon & cảm biến
// ==========================================================================

const _studioPoolCache = new WeakMap();
const _headlessPoolFlags = new WeakMap();

function _tagShared(obj) {
  if (!obj) return obj;
  obj.userData = { ...(obj.userData || {}), _sharedCached: true, _studioPbrShared: true };
  return obj;
}

function _mkCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function _seededRand(seedInit = 1337) {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function _makeTex(THREE, canvas, opts = {}) {
  if (!canvas || !THREE) return null;
  const tex = new THREE.CanvasTexture(canvas);
  if ('colorSpace' in tex) {
    if (opts.srgb && THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if (opts.linear && THREE.NoColorSpace !== undefined) {
      tex.colorSpace = THREE.NoColorSpace;
    }
  }
  if (opts.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.anisotropy = opts.anisotropy ?? 4;
  tex.needsUpdate = true;
  return _tagShared(tex);
}

/**
 * 1. Bộ map Nhôm định hình xước mịn + Sơn tĩnh điện Powder-Coat micro-grain + Dải băng ESD nhám
 */
function buildMechanicalMaps(THREE) {
  // Brushed anodized aluminum roughness + fine anisotropic hairline streaks + T-slot groove (256x256)
  const cAl = _mkCanvas(256, 256);
  const cAlBump = _mkCanvas(256, 256);
  if (cAl && cAlBump) {
    const ctx = cAl.getContext('2d');
    const bctx = cAlBump.getContext('2d');
    const rnd = _seededRand(4242);
    ctx.fillStyle = '#c2c7cf';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);

    // Base horizontal extrusion tonal banding + anisotropic brushed-aluminum scanlines
    for (let y = 0; y < 256; y++) {
      const wave = Math.sin(y * 0.19) * 8 + Math.sin(y * 0.67) * 5;
      const v = Math.max(132, Math.min(242, Math.round(182 + wave + (rnd() - 0.5) * 46)));
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, 256, 1);

      const bv = Math.max(88, Math.min(168, Math.round(128 + wave * 0.7 + (rnd() - 0.5) * 38)));
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(0, y, 256, 1);
    }

    // Crisp fine hairline anisotropic micro-scratches (segmented horizontal streaks)
    for (let i = 0; i < 620; i++) {
      const x = rnd() * 256;
      const y = Math.floor(rnd() * 256);
      const len = 18 + rnd() * 92;
      const bright = rnd() > 0.46;
      ctx.fillStyle = bright ? 'rgba(248,250,252,0.24)' : 'rgba(72,84,102,0.22)';
      ctx.fillRect(x, y, len, 1);
      if (x + len > 256) ctx.fillRect(0, y, (x + len) - 256, 1);

      bctx.fillStyle = bright ? 'rgba(206,206,206,0.34)' : 'rgba(62,62,62,0.34)';
      bctx.fillRect(x, y, len, 1);
      if (x + len > 256) bctx.fillRect(0, y, (x + len) - 256, 1);
    }

    // Deeper recessed T-slot groove with chamfered specular upper/lower bevel lips
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, 121, 256, 2);
    ctx.fillStyle = 'rgba(18,26,38,0.52)';
    ctx.fillRect(0, 123, 256, 10);
    ctx.fillStyle = 'rgba(8,14,24,0.62)';
    ctx.fillRect(0, 125, 256, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 133, 256, 2);

    bctx.fillStyle = '#c4c4c4';
    bctx.fillRect(0, 121, 256, 2);
    bctx.fillStyle = '#484848';
    bctx.fillRect(0, 123, 256, 2);
    bctx.fillStyle = '#141414';
    bctx.fillRect(0, 125, 256, 6);
    bctx.fillStyle = '#484848';
    bctx.fillRect(0, 131, 256, 2);
    bctx.fillStyle = '#bcbcbc';
    bctx.fillRect(0, 133, 256, 2);
  }

  // Powder-coat industrial metal micro-speckle roughness + orange-peel micro-grain bump (256x256)
  const cPow = _mkCanvas(256, 256);
  const cPowBump = _mkCanvas(256, 256);
  if (cPow && cPowBump) {
    const ctx = cPow.getContext('2d');
    const bctx = cPowBump.getContext('2d');
    const rnd = _seededRand(9191);
    ctx.fillStyle = '#9e9e9e';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);

    // Medium orange-peel powder-coat undulations (wrapped cleanly across tile edges)
    for (let i = 0; i < 1100; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      const r = 2.0 + rnd() * 3.2;
      const isPeak = rnd() > 0.48;
      const rv = isPeak ? Math.round(134 + rnd() * 30) : Math.round(166 + rnd() * 34);
      ctx.fillStyle = `rgba(${rv},${rv},${rv},0.28)`;
      ctx.fillRect(x, y, r, r);

      const bv = isPeak ? Math.round(142 + rnd() * 26) : Math.round(92 + rnd() * 24);
      bctx.fillStyle = `rgba(${bv},${bv},${bv},0.34)`;
      bctx.fillRect(x, y, r, r);
      if (x + r > 256) bctx.fillRect(x - 256, y, r, r);
      if (y + r > 256) bctx.fillRect(x, y - 256, r, r);
    }

    // Crisp electrostatic powder-coat micro-grain speckles
    for (let i = 0; i < 4800; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      const sz = 1 + rnd() * 1.4;
      const v = Math.round(122 + rnd() * 88);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, sz, sz);

      const bv = Math.round(96 + rnd() * 68);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(x, y, sz, sz);
    }
  }

  // ESD Conveyor PVC belt neutral micro-weave luminance map (256x256)
  // Giữ nền sáng trung tính để KHÔNG nhân tối màu gốc pvcBeltGreen (#179169)!
  const cBelt = _mkCanvas(256, 256);
  const cBeltBump = _mkCanvas(256, 256);
  if (cBelt && cBeltBump) {
    const ctx = cBelt.getContext('2d');
    const bctx = cBeltBump.getContext('2d');
    const rnd = _seededRand(7331);
    ctx.fillStyle = '#f2f5f3';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);
    // Vân dệt dọc siêu mịn không tạo vạch chạy gây rối mắt
    for (let y = 0; y < 256; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(15,23,42,0.028)';
      ctx.fillRect(0, y, 256, 2);
      bctx.fillStyle = y % 8 === 0 ? '#909090' : '#707070';
      bctx.fillRect(0, y, 256, 2);
    }
    for (let i = 0; i < 900; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.022)';
      ctx.fillRect(x, y, 2, 2);
    }
  }

  return {
    brushedRoughMap: _makeTex(THREE, cAl, { linear: true, repeat: [2, 2] }),
    brushedBumpMap: _makeTex(THREE, cAlBump, { linear: true, repeat: [2, 2] }),
    powderRoughMap: _makeTex(THREE, cPow, { linear: true, repeat: [3, 3] }),
    powderBumpMap: _makeTex(THREE, cPowBump, { linear: true, repeat: [3, 3] }),
    esdBeltColorMap: _makeTex(THREE, cBelt, { srgb: true, repeat: [4, 1] }),
    esdBeltBumpMap: _makeTex(THREE, cBeltBump, { linear: true, repeat: [4, 1] })
  };
}

/**
 * 2. Tường Panel Phòng Sạch EPS (khe ghép dọc 1.2m + nẹp đỉnh + len chân tường công nghiệp & AO mềm)
 */
function buildCleanroomWallMaps(THREE, isLight = true) {
  const c = _mkCanvas(512, 512);
  const bc = _mkCanvas(512, 512);
  if (c && bc) {
    const ctx = c.getContext('2d');
    const bctx = bc.getContext('2d');
    const rnd = _seededRand(isLight ? 5511 : 5519);
    const baseHex = isLight ? '#f1f4f8' : '#d6dfe9';
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 512);

    // Architectural studio vertical luminance gradient (soft skylight top -> deeper floor-contact AO)
    const vGrad = ctx.createLinearGradient(0, 0, 0, 512);
    vGrad.addColorStop(0.0, 'rgba(255,255,255,0.14)');
    vGrad.addColorStop(0.06, 'rgba(255,255,255,0.04)');
    vGrad.addColorStop(0.72, 'rgba(0,0,0,0.00)');
    vGrad.addColorStop(0.86, 'rgba(15,23,42,0.06)');
    vGrad.addColorStop(0.94, 'rgba(15,23,42,0.16)');
    vGrad.addColorStop(1.0, 'rgba(15,23,42,0.28)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle coated-steel panel micro-finish
    for (let i = 0; i < 900; i++) {
      const gx = rnd() * 512;
      const gy = 18 + rnd() * 462;
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.022)' : 'rgba(30,41,59,0.020)';
      ctx.fillRect(gx, gy, 2, 2);
    }

    bctx.fillStyle = '#848484';
    bctx.fillRect(0, 0, 512, 512);

    // Sharper vertical EPS panel seam joints (mỗi 256px = ~1.2m) with highlight/shadow edge bevel
    for (const sx of [0, 256]) {
      // Left shadow bevel
      if (sx > 0) {
        ctx.fillStyle = isLight ? 'rgba(71,85,105,0.18)' : 'rgba(15,23,42,0.28)';
        ctx.fillRect(sx - 2, 0, 2, 512);
        bctx.fillStyle = '#606060';
        bctx.fillRect(sx - 2, 0, 2, 512);
      } else {
        ctx.fillStyle = isLight ? 'rgba(71,85,105,0.18)' : 'rgba(15,23,42,0.28)';
        ctx.fillRect(510, 0, 2, 512);
        bctx.fillStyle = '#606060';
        bctx.fillRect(510, 0, 2, 512);
      }
      // Deep center gasket groove
      ctx.fillStyle = isLight ? 'rgba(51,65,85,0.38)' : 'rgba(15,23,42,0.56)';
      ctx.fillRect(sx, 0, 3.5, 512);
      // Crisp specular highlight edge bevel on adjacent panel shoulder
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.72)' : 'rgba(241,245,249,0.52)';
      ctx.fillRect(sx + 3.5, 0, 2.5, 512);

      bctx.fillStyle = '#181818';
      bctx.fillRect(sx, 0, 4, 512);
      bctx.fillStyle = '#b4b4b4';
      bctx.fillRect(sx + 4, 0, 2, 512);
    }

    // Subtle top architectural cornice trim channel (top ~3% of wall)
    ctx.fillStyle = isLight ? '#d5dde7' : '#aebbc9';
    ctx.fillRect(0, 0, 512, 13);
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.55)' : 'rgba(241,245,249,0.35)';
    ctx.fillRect(0, 11, 512, 2);
    ctx.fillStyle = isLight ? 'rgba(30,41,59,0.26)' : 'rgba(15,23,42,0.42)';
    ctx.fillRect(0, 13, 512, 3);
    bctx.fillStyle = '#b6b6b6';
    bctx.fillRect(0, 0, 512, 13);
    bctx.fillStyle = '#2c2c2c';
    bctx.fillRect(0, 13, 512, 3);

    // Đường nẹp ngang thanh nhôm bảo vệ ở cao độ ~1.05m
    ctx.fillStyle = isLight ? 'rgba(148,163,184,0.34)' : 'rgba(100,116,139,0.42)';
    ctx.fillRect(0, 354, 512, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    ctx.fillRect(0, 352, 512, 2);
    ctx.fillStyle = 'rgba(15,23,42,0.24)';
    ctx.fillRect(0, 362, 512, 2.5);
    bctx.fillStyle = '#bebebe';
    bctx.fillRect(0, 353, 512, 9);
    bctx.fillStyle = '#3c3c3c';
    bctx.fillRect(0, 362, 512, 2);

    // Industrial cleanroom baseboard skirting strip along bottom 6% (y = 481..512)
    const skirtY = 481;
    const skirtH = 512 - skirtY;
    const skirtGrad = ctx.createLinearGradient(0, skirtY, 0, 512);
    if (isLight) {
      skirtGrad.addColorStop(0.0, '#c6d0dc');
      skirtGrad.addColorStop(0.18, '#b4c0cf');
      skirtGrad.addColorStop(0.76, '#9eabbc');
      skirtGrad.addColorStop(1.0, '#6e7c90');
    } else {
      skirtGrad.addColorStop(0.0, '#96a5b7');
      skirtGrad.addColorStop(0.18, '#8090a4');
      skirtGrad.addColorStop(0.76, '#64748b');
      skirtGrad.addColorStop(1.0, '#3e4c5e');
    }
    ctx.fillStyle = skirtGrad;
    ctx.fillRect(0, skirtY, 512, skirtH);

    // Crisp anodized trim shadow groove + specular top lip on baseboard skirting
    ctx.fillStyle = isLight ? 'rgba(15,23,42,0.32)' : 'rgba(8,14,24,0.48)';
    ctx.fillRect(0, skirtY - 3, 512, 3);
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.68)' : 'rgba(226,232,240,0.44)';
    ctx.fillRect(0, skirtY, 512, 2);
    // Floor-contact deep AO band at wall base
    const baseAo = ctx.createLinearGradient(0, 500, 0, 512);
    baseAo.addColorStop(0.0, 'rgba(8,14,24,0.00)');
    baseAo.addColorStop(1.0, 'rgba(8,14,24,0.38)');
    ctx.fillStyle = baseAo;
    ctx.fillRect(0, 500, 512, 12);

    bctx.fillStyle = '#242424';
    bctx.fillRect(0, skirtY - 3, 512, 3);
    bctx.fillStyle = '#c8c8c8';
    bctx.fillRect(0, skirtY, 512, skirtH);
  }
  return {
    map: _makeTex(THREE, c, { srgb: true, repeat: [1, 1] }),
    bumpMap: _makeTex(THREE, bc, { linear: true, repeat: [1, 1] })
  };
}

/**
 * 3. Bảng SOP hướng dẫn thao tác có sơ đồ trực quan (256x192)
 */
function buildSopSheetTexture(THREE) {
  const c = _mkCanvas(256, 192);
  if (c) {
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 192);

    // Thanh tiêu đề xanh công nghiệp
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(0, 0, 256, 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('WORK INSTRUCTION · SOP', 10, 17);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(210, 6, 36, 14);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('ESD', 218, 16);

    // 2 khung ảnh sơ đồ lắp ráp PCB bên trái
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 34, 114, 72);
    ctx.fillStyle = '#dcfce7';
    ctx.fillRect(14, 38, 106, 64);
    // Hình minh họa bo mạch PCB nhỏ
    ctx.fillStyle = '#15803d';
    ctx.fillRect(28, 48, 76, 44);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(42, 56, 18, 18);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(68, 54, 14, 12);
    ctx.fillRect(68, 72, 20, 12);
    // Mũi tên chỉ điểm thao tác đỏ
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(22, 44);
    ctx.lineTo(44, 58);
    ctx.stroke();

    // Khung sơ đồ bước 2 bên phải
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(132, 34, 114, 72);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(136, 38, 106, 64);
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(148, 52, 34, 36);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(194, 56, 38, 12);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(194, 74, 38, 12);

    // Các dòng bảng kiểm tra tiêu chuẩn phía dưới
    for (let i = 0; i < 4; i++) {
      const y = 118 + i * 16;
      ctx.fillStyle = i % 2 === 0 ? '#e2e8f0' : '#f1f5f9';
      ctx.fillRect(10, y, 236, 12);
      ctx.fillStyle = '#334155';
      ctx.fillRect(16, y + 4, 82 + (i % 2) * 32, 4);
      ctx.fillStyle = i === 3 ? '#f59e0b' : '#10b981';
      ctx.fillRect(214, y + 3, 24, 6);
    }
  }
  return _makeTex(THREE, c, { srgb: true });
}

/**
 * 4. Đồng phục phòng sạch ESD kẻ caro xanh nhỏ (giống thực tế xưởng điện tử)
 */
function buildEsdCoatTexture(THREE, baseColor = '#4fa3e0', gridColor = '#28689e') {
  const c = _mkCanvas(256, 256);
  if (c) {
    const ctx = c.getContext('2d');
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, 256, 256);
    // Lưới sợi carbon chống tĩnh điện kẻ ô vuông mịn
    ctx.strokeStyle = gridColor;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 256; i += 12) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
    }
    // Nhẹ sớ vải dệt
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = '#ffffff';
    for (let y = 0; y < 256; y += 3) ctx.fillRect(0, y, 256, 1);
  }
  return _makeTex(THREE, c, { srgb: true, repeat: [3, 3] });
}

/**
 * 5. Mặt trên bo mạch PCB nguồn & SMT chi tiết (mạch đồng, chân vàng ENIG, QFN/BGA, SMD & silkscreen fiducial)
 */
function buildPcbTopTexture(THREE, variant = 'psu') {
  const c = _mkCanvas(256, 256);
  if (c) {
    const ctx = c.getContext('2d');
    if (variant === 'box') {
      // Hộp thành phẩm đóng gói sạch có tem mã vạch
      ctx.fillStyle = '#d6b98c';
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(114, 0, 28, 256);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(22, 26, 76, 52);
      ctx.fillStyle = '#0f172a';
      for (let x = 28; x < 90; x += 5) ctx.fillRect(x, 34, x % 10 === 0 ? 3 : 1.5, 28);
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(28, 66, 48, 6);
    } else {
      // Nền mặt nạ hàn xanh lục PCB chuẩn SMT/PSU với hiệu ứng chiều sâu FR-4
      const maskGrad = ctx.createLinearGradient(0, 0, 256, 256);
      if (variant === 'smt') {
        maskGrad.addColorStop(0.0, '#145a32');
        maskGrad.addColorStop(0.5, '#0f4726');
        maskGrad.addColorStop(1.0, '#166534');
      } else {
        maskGrad.addColorStop(0.0, '#166b38');
        maskGrad.addColorStop(0.5, '#13572e');
        maskGrad.addColorStop(1.0, '#1a753f');
      }
      ctx.fillStyle = maskGrad;
      ctx.fillRect(0, 0, 256, 256);

      // Subtle FR-4 fiberglass copper-pour ground plane sheen
      ctx.fillStyle = 'rgba(34,197,94,0.08)';
      for (let gx = 16; gx < 240; gx += 8) {
        ctx.fillRect(gx, 16, 1, 224);
        ctx.fillRect(16, gx, 224, 1);
      }

      // Crisp 45-degree routed copper bus traces + plated gold via holes
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 12; i++) {
        const y = 30 + i * 15;
        const bendX = 88 + (i % 3) * 16;
        ctx.beginPath();
        ctx.moveTo(22, y);
        ctx.lineTo(bendX, y);
        ctx.lineTo(bendX + 18, y + 10);
        ctx.lineTo(232, y + 10);
        ctx.stroke();
      }
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 6; i++) {
        const x = 36 + i * 32;
        ctx.beginPath();
        ctx.moveTo(x, 26);
        ctx.lineTo(x, 114);
        ctx.lineTo(x + 12, 126);
        ctx.lineTo(x + 12, 214);
        ctx.stroke();
      }

      // ENIG plated via holes along trace junctions
      for (const [vx, vy] of [[106, 40], [122, 70], [104, 110], [128, 152], [218, 86], [218, 166], [34, 128], [116, 198]]) {
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(vx, vy, 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#090f1a';
        ctx.beginPath(); ctx.arc(vx, vy, 1.3, 0, Math.PI * 2); ctx.fill();
      }

      // Crisp white silkscreen border, courtyards & optical fiducial targets
      ctx.strokeStyle = 'rgba(248,250,252,0.82)';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(9, 9, 238, 238);
      ctx.strokeStyle = 'rgba(248,250,252,0.58)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(32, 34, 70, 64);
      ctx.strokeRect(134, 124, 78, 70);

      // 4 corner gold mounting holes + crisp white optical fiducials
      for (const [gx, gy] of [[20, 20], [236, 20], [20, 236], [236, 236]]) {
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(gx, gy, 7.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(gx - 1.5, gy - 1.5, 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0b1220';
        ctx.beginPath(); ctx.arc(gx, gy, 3.4, 0, Math.PI * 2); ctx.fill();
      }
      for (const [fx, fy] of [[34, 214], [222, 34]]) {
        ctx.fillStyle = '#0f291a';
        ctx.beginPath(); ctx.arc(fx, fy, 6.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(fx, fy, 6.5, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#eab308';
        ctx.beginPath(); ctx.arc(fx, fy, 2.8, 0, Math.PI * 2); ctx.fill();
      }

      // QFN & BGA IC packages with high-contrast silver/tin pads & pin-1 silkscreen dots
      ctx.fillStyle = '#111827';
      ctx.fillRect(40, 42, 54, 48);
      ctx.fillRect(142, 134, 62, 52);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(42, 44, 50, 44);
      ctx.strokeRect(144, 136, 58, 48);
      // Pin-1 laser-etched markers & micro IC legend
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath(); ctx.arc(47, 49, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(149, 141, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(226,232,240,0.45)';
      ctx.fillRect(50, 62, 32, 3);
      ctx.fillRect(50, 68, 22, 2);
      ctx.fillRect(156, 155, 36, 3);
      ctx.fillRect(156, 161, 26, 2);

      // High-contrast silver QFN/QFP IC leads & solder fillets
      for (let k = 0; k < 7; k++) {
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(33, 45 + k * 6.5, 7, 3.2);
        ctx.fillRect(94, 45 + k * 6.5, 7, 3.2);
        ctx.fillRect(45 + k * 6.5, 35, 3.2, 7);
        ctx.fillRect(45 + k * 6.5, 90, 3.2, 7);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(34, 45 + k * 6.5, 4, 1.2);
        ctx.fillRect(96, 45 + k * 6.5, 4, 1.2);
      }
      for (let k = 0; k < 8; k++) {
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(146 + k * 7.2, 127, 3.8, 7);
        ctx.fillRect(146 + k * 7.2, 186, 3.8, 7);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(146 + k * 7.2, 128, 3.8, 1.4);
      }

      // Surface-mount SMD passive components (ceramic caps & chip resistors with silver end caps)
      const smdList = [
        [42, 118, '#c89d54'], [62, 118, '#1e293b'], [82, 118, '#c89d54'],
        [42, 140, '#1e293b'], [62, 140, '#c89d54'], [82, 140, '#1e293b'],
        [42, 168, '#c89d54'], [66, 168, '#1e293b'], [92, 168, '#c89d54'],
        [140, 108, '#c89d54'], [162, 108, '#1e293b'], [184, 108, '#c89d54']
      ];
      for (const [sx, sy, bodyCol] of smdList) {
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(sx, sy, 14, 7);
        ctx.fillStyle = bodyCol;
        ctx.fillRect(sx + 3, sy, 8, 7);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(sx + 0.5, sy + 0.5, 2.2, 2);
        ctx.fillRect(sx + 11.3, sy + 0.5, 2.2, 2);
      }

      // Crisp ENIG gold edge connector fingers along bottom edge
      for (let k = 0; k < 11; k++) {
        const fx = 42 + k * 15;
        ctx.fillStyle = '#ca8a04';
        ctx.fillRect(fx, 222, 10, 20);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(fx + 1, 223, 8, 18);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(fx + 2, 224, 3, 16);
      }

      if (variant === 'psu') {
        // High-voltage transformer Kapton-taped bobbin + silkscreen caution outline
        ctx.fillStyle = '#facc15';
        ctx.fillRect(138, 40, 68, 56);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(142, 44, 60, 10);
        ctx.fillStyle = '#b45309';
        ctx.fillRect(138, 63, 68, 8);
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 3;
        ctx.strokeRect(138, 40, 68, 56);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(133, 35, 78, 66);
      } else {
        // SMT secondary BGA / RF shield frame with bright brushed tin cover
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(138, 42, 66, 52);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(142, 46, 58, 12);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2;
        ctx.strokeRect(138, 42, 66, 52);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(150, 68, 42, 4);
      }

      // Crisp white silkscreen reference labels
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('U1', 42, 32);
      ctx.fillText('U2', 140, 122);
      ctx.fillText('J1', 210, 236);
      ctx.fillText(variant === 'psu' ? 'T1' : 'RF1', 140, 32);
    }
  }
  return _makeTex(THREE, c, { srgb: true });
}

/**
 * 6. Quầng sáng mềm (Soft Radial Glow & Linear Light Wash) dùng cho đèn LED & Andon
 */
function buildGlowTextures(THREE) {
  // Radial halo (Andon tower / LED beacon / Sensor glow)
  const cr = _mkCanvas(128, 128);
  if (cr) {
    const ctx = cr.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.62, 'rgba(255,255,255,0.14)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.00)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }

  // Linear soft light wash (cho đèn tuýp LED băng tải chiếu dịu xuống mặt bàn thao tác)
  const cl = _mkCanvas(128, 64);
  if (cl) {
    const ctx = cl.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0.0, 'rgba(240,249,255,0.42)');
    g.addColorStop(0.42, 'rgba(224,242,254,0.14)');
    g.addColorStop(1.0, 'rgba(224,242,254,0.00)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 64);
  }

  // Wall-to-floor soft AO strip
  const cao = _mkCanvas(64, 128);
  if (cao) {
    const ctx = cao.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0.0, 'rgba(4,10,22,0.00)');
    g.addColorStop(0.5, 'rgba(4,10,22,0.34)');
    g.addColorStop(1.0, 'rgba(4,10,22,0.00)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 128);
  }

  return {
    radialGlowTex: _makeTex(THREE, cr, { srgb: true }),
    ledWashTex: _makeTex(THREE, cl, { srgb: true }),
    wallAoTex: _makeTex(THREE, cao)
  };
}

/**
 * 7. Bộ vật liệu kiến trúc Wave 43 (Cầu thang, Lan can an toàn & Vách ngăn văn phòng/nhà xưởng)
 */
function buildArchitecturalCatalogTextures(THREE) {
  // 7a. Ô gạch men/porcelain xám sáng mờ (#d8dde3) kèm mạch ron sắc nét (#94a3b8) (512x512 sRGB)
  const cTile = _mkCanvas(512, 512);
  if (cTile) {
    const ctx = cTile.getContext('2d');
    const rnd = _seededRand(4301);
    ctx.fillStyle = '#d8dde3';
    ctx.fillRect(0, 0, 512, 512);

    const step = 128;
    for (let ty = 0; ty < 4; ty++) {
      for (let tx = 0; tx < 4; tx++) {
        const x0 = tx * step;
        const y0 = ty * step;
        const delta = Math.round((rnd() - 0.5) * 6);
        const r = Math.max(0, Math.min(255, 0xd8 + delta));
        const g = Math.max(0, Math.min(255, 0xdd + delta));
        const b = Math.max(0, Math.min(255, 0xe3 + delta));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x0 + 2, y0 + 2, step - 4, step - 4);

        const grad = ctx.createLinearGradient(x0, y0, x0 + step, y0 + step);
        grad.addColorStop(0.0, 'rgba(255,255,255,0.05)');
        grad.addColorStop(0.5, 'rgba(255,255,255,0.00)');
        grad.addColorStop(1.0, 'rgba(15,23,42,0.025)');
        ctx.fillStyle = grad;
        ctx.fillRect(x0 + 3, y0 + 3, step - 6, step - 6);

        // Viền vát sáng siêu mảnh sát mép gạch
        ctx.strokeStyle = 'rgba(248,250,252,0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x0 + 2.5, y0 + 2.5, step - 5, step - 5);
      }
    }
    // Hạt vi mô bề mặt gạch mờ
    for (let i = 0; i < 1800; i++) {
      const gx = rnd() * 512;
      const gy = rnd() * 512;
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(30,41,59,0.028)';
      ctx.fillRect(gx, gy, 1.5, 1.5);
    }
    // Mạch ron xám sắc nét (#94a3b8) tuần hoàn tại biên 0..512
    ctx.fillStyle = '#94a3b8';
    for (const p of [128, 256, 384]) {
      ctx.fillRect(p - 1.5, 0, 3, 512);
      ctx.fillRect(0, p - 1.5, 512, 3);
    }
    ctx.fillRect(0, 0, 1.5, 512);
    ctx.fillRect(510.5, 0, 1.5, 512);
    ctx.fillRect(0, 0, 512, 1.5);
    ctx.fillRect(0, 510.5, 512, 1.5);
  }

  // 7b. Sọc chéo cảnh báo an toàn 45° vàng (#facc15) - đen than (#18181b) tuần hoàn không vết nối (256x256 sRGB)
  const cHazard = _mkCanvas(256, 256);
  if (cHazard) {
    const ctx = cHazard.getContext('2d');
    const rnd = _seededRand(4302);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#facc15';
    for (let offset = -256; offset <= 512; offset += 64) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + 32, 0);
      ctx.lineTo(offset + 32 - 256, 256);
      ctx.lineTo(offset - 256, 256);
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.035)';
      ctx.fillRect(rnd() * 256, rnd() * 256, 1.5, 1.5);
    }
  }

  // 7c. Lưới thép hàn sơn tĩnh điện xám than kèm alphaMap ô vuông xuyên thấu sắc nét (256x256)
  const cWire = _mkCanvas(256, 256);
  const cWireAlpha = _mkCanvas(256, 256);
  if (cWire && cWireAlpha) {
    const ctx = cWire.getContext('2d');
    const actx = cWireAlpha.getContext('2d');
    // Nền xám than đồng màu trên color map để chống viền đen/trắng khi nội suy mipmap
    ctx.fillStyle = '#1f252e';
    ctx.fillRect(0, 0, 256, 256);
    // Nền đen hoàn toàn (alpha = 0) cho các ô vuông xuyên thấu trên alphaMap
    actx.fillStyle = '#000000';
    actx.fillRect(0, 0, 256, 256);

    const cell = 32;
    const drawVWire = (xCenter) => {
      ctx.fillStyle = '#2d3643';
      ctx.fillRect(xCenter - 2, 0, 4, 256);
      ctx.fillStyle = '#526071';
      ctx.fillRect(xCenter - 0.8, 0, 1.4, 256);
      actx.fillStyle = '#ffffff';
      actx.fillRect(xCenter - 2, 0, 4, 256);
    };
    const drawHWire = (yCenter) => {
      ctx.fillStyle = '#2d3643';
      ctx.fillRect(0, yCenter - 2, 256, 4);
      ctx.fillStyle = '#526071';
      ctx.fillRect(0, yCenter - 0.8, 256, 1.4);
      actx.fillStyle = '#ffffff';
      actx.fillRect(0, yCenter - 2, 256, 4);
    };

    for (let k = 0; k <= 256; k += cell) {
      drawVWire(k);
      drawHWire(k);
    }
    // Mối hàn điểm tại các giao điểm sợi thép
    for (let y = 0; y <= 256; y += cell) {
      for (let x = 0; x <= 256; x += cell) {
        ctx.fillStyle = '#64748b';
        ctx.fillRect(x - 2.2, y - 2.2, 4.4, 4.4);
        actx.fillStyle = '#ffffff';
        actx.fillRect(x - 2.5, y - 2.5, 5, 5);
      }
    }
  }

  // 7d. Tấm sàn thép mạ kẽm dập lỗ gân chống trượt (#9ca3af) cho bậc thang hở công nghiệp (256x256 sRGB)
  const cGrate = _mkCanvas(256, 256);
  if (cGrate) {
    const ctx = cGrate.getContext('2d');
    const rnd = _seededRand(4304);
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(0, 0, 256, 256);

    // Vân hoa kẽm nhúng nóng nhẹ
    for (let i = 0; i < 1100; i++) {
      const gx = rnd() * 256;
      const gy = rnd() * 256;
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(241,245,249,0.14)' : 'rgba(71,85,105,0.12)';
      ctx.fillRect(gx, gy, 3, 2);
    }

    // Thanh chịu lực dọc & thanh giằng ngang thép mạ kẽm
    for (let y = 0; y < 256; y += 32) {
      ctx.fillStyle = '#b6bec8';
      ctx.fillRect(0, y, 256, 4);
      ctx.fillStyle = '#6b7280';
      ctx.fillRect(0, y + 4, 256, 2);
    }
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(x, 0, 3, 256);
      ctx.fillStyle = '#52525b';
      ctx.fillRect(x + 3, 0, 1.5, 256);
    }

    // Hàng lỗ dập chống trượt so le kèm gờ gân nổi sáng quanh mép lỗ
    for (let row = 0; row < 8; row++) {
      const cy = row * 32 + 18;
      const xShift = (row % 2) * 16;
      for (let col = 0; col < 8; col++) {
        const cx = ((col * 32 + 16 + xShift) % 256);
        ctx.fillStyle = '#d1d5db';
        ctx.fillRect(cx - 8, cy - 5, 16, 10);
        ctx.fillStyle = '#1f2937';
        ctx.fillRect(cx - 6, cy - 3, 12, 6);
        // Gân nhám hình thoi nhỏ giữa các lỗ dập
        const rx = (cx + 16) % 256;
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(rx - 2, cy - 2, 4, 4);
      }
    }
  }

  // 7e. Nỉ tiêu âm kiến trúc dệt mịn tông xám lạnh (#b8c0ca) cho vách ngăn văn phòng (256x256 sRGB)
  const cFelt = _mkCanvas(256, 256);
  if (cFelt) {
    const ctx = cFelt.getContext('2d');
    const rnd = _seededRand(4305);
    ctx.fillStyle = '#b8c0ca';
    ctx.fillRect(0, 0, 256, 256);

    for (let y = 0; y < 256; y += 2) {
      ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(51,65,85,0.045)';
      ctx.fillRect(0, y, 256, 1);
    }
    for (let x = 0; x < 256; x += 2) {
      ctx.fillStyle = x % 4 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(51,65,85,0.035)';
      ctx.fillRect(x, 0, 1, 256);
    }
    // Sợi nỉ đan chéo siêu mịn không gây nhiễu moiré
    ctx.lineWidth = 1;
    for (let i = 0; i < 2200; i++) {
      const fx = rnd() * 256;
      const fy = rnd() * 256;
      const ang = rnd() * Math.PI;
      const len = 1.5 + rnd() * 2.6;
      ctx.strokeStyle = rnd() > 0.48 ? 'rgba(241,245,249,0.16)' : 'rgba(71,85,105,0.15)';
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len);
      ctx.stroke();
    }
  }

  // 7f. Kính trong suốt kèm dải cát mờ ngang 34% chính giữa (alpha ~0.22 vùng trong, ~0.76 dải mờ) (256x256)
  const cGlass = _mkCanvas(256, 256);
  const cGlassAlpha = _mkCanvas(256, 256);
  if (cGlass && cGlassAlpha) {
    const ctx = cGlass.getContext('2d');
    const actx = cGlassAlpha.getContext('2d');
    const rnd = _seededRand(4306);

    const bandH = Math.round(256 * 0.34); // 87px (~34%)
    const bandY0 = Math.round((256 - bandH) * 0.5); // 85
    const bandY1 = bandY0 + bandH; // 172

    // Vùng kính trong suốt
    ctx.fillStyle = '#d9e6f2';
    ctx.fillRect(0, 0, 256, 256);
    const sheen = ctx.createLinearGradient(0, 0, 256, 256);
    sheen.addColorStop(0.0, 'rgba(255,255,255,0.10)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1.0, 'rgba(255,255,255,0.08)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, 256, 256);

    // Dải kính phun cát mờ trắng xám ở 34% chính giữa
    ctx.fillStyle = '#eef2f6';
    ctx.fillRect(0, bandY0, 256, bandH);
    for (let i = 0; i < 1400; i++) {
      const fx = rnd() * 256;
      const fy = bandY0 + rnd() * bandH;
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.20)' : 'rgba(148,163,184,0.12)';
      ctx.fillRect(fx, fy, 1.5, 1.5);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, bandY0, 256, 1.5);
    ctx.fillRect(0, bandY1 - 1.5, 256, 1.5);

    // AlphaMap tuyến tính: ~0.22 (rgb 56) vùng kính trong, ~0.76 (rgb 194) dải kính mờ
    actx.fillStyle = 'rgb(56,56,56)';
    actx.fillRect(0, 0, 256, 256);
    actx.fillStyle = 'rgb(194,194,194)';
    actx.fillRect(0, bandY0, 256, bandH);
    actx.fillStyle = 'rgb(210,210,210)';
    actx.fillRect(0, bandY0, 256, 1.5);
    actx.fillRect(0, bandY1 - 1.5, 256, 1.5);
  }

  return {
    lightGrayTileMap: _makeTex(THREE, cTile, { srgb: true, repeat: [1, 1] }),
    hazardStripeMap: _makeTex(THREE, cHazard, { srgb: true, repeat: [1, 1] }),
    wireMeshMap: _makeTex(THREE, cWire, { srgb: true, repeat: [1, 1] }),
    wireMeshAlphaMap: _makeTex(THREE, cWireAlpha, { linear: true, repeat: [1, 1] }),
    galvGratingMap: _makeTex(THREE, cGrate, { srgb: true, repeat: [1, 1] }),
    acousticFeltMap: _makeTex(THREE, cFelt, { srgb: true, repeat: [1, 1] }),
    frostedBandGlassMap: _makeTex(THREE, cGlass, { srgb: true, repeat: [1, 1] }),
    frostedBandAlphaMap: _makeTex(THREE, cGlassAlpha, { linear: true, repeat: [1, 1] })
  };
}

/**
 * Trả về trọn bộ tài nguyên PBR & Decal dùng chung (tạo 1 lần duy nhất cho mỗi instance THREE)
 */
export function getStudioPbrTextures(THREE) {
  if (!THREE) return {};
  const hasDoc = typeof document !== 'undefined';
  let pool = _studioPoolCache.get(THREE);
  if (pool && (!_headlessPoolFlags.get(pool) || !hasDoc)) return pool;

  const mech = buildMechanicalMaps(THREE);
  const wallLight = buildCleanroomWallMaps(THREE, true);
  const wallDark = buildCleanroomWallMaps(THREE, false);
  const glows = buildGlowTextures(THREE);
  const arch = buildArchitecturalCatalogTextures(THREE);

  pool = {
    ...mech,
    wallEpsLightMap: wallLight.map,
    wallEpsLightBump: wallLight.bumpMap,
    wallEpsDarkMap: wallDark.map,
    wallEpsDarkBump: wallDark.bumpMap,
    sopSheetMap: buildSopSheetTexture(THREE),
    esdCoatBlueMap: buildEsdCoatTexture(THREE, '#4a9cd8', '#1e5b8d'),
    esdCoatPinkMap: buildEsdCoatTexture(THREE, '#e49bbd', '#b05d86'),
    pcbPsuTopMap: buildPcbTopTexture(THREE, 'psu'),
    pcbSmtTopMap: buildPcbTopTexture(THREE, 'smt'),
    boxFinishedTopMap: buildPcbTopTexture(THREE, 'box'),
    ...glows,
    ...arch
  };

  if (!hasDoc) {
    _headlessPoolFlags.set(pool, true);
  }
  _studioPoolCache.set(THREE, pool);
  return pool;
}

/**
 * Tạo Sprite quầng phát sáng mềm dùng chung cho Andon / Đèn LED / Cảm biến
 */
export function createGlowHaloSprite(THREE, hexColor = '#22c55e', scaleM = 0.28, opacity = 0.58) {
  const pool = getStudioPbrTextures(THREE);
  const mat = new THREE.SpriteMaterial({
    map: pool.radialGlowTex || null,
    color: new THREE.Color(hexColor),
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scaleM, scaleM, 1);
  sp.renderOrder = 4;
  return sp;
}
