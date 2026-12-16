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

function _tagShared(obj) {
  if (!obj) return obj;
  obj.userData = obj.userData || {};
  obj.userData._sharedCached = true;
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
  if (opts.srgb && 'colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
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
 * 1. Bộ map Nhôm định hình xước mịn + Sơn tĩnh điện Powder-Coat + Dải băng ESD nhám
 */
function buildMechanicalMaps(THREE) {
  // Brushed anodized aluminum roughness + subtle color grain (256x256)
  const cAl = _mkCanvas(256, 256);
  const cAlBump = _mkCanvas(256, 256);
  if (cAl && cAlBump) {
    const ctx = cAl.getContext('2d');
    const bctx = cAlBump.getContext('2d');
    const rnd = _seededRand(4242);
    ctx.fillStyle = '#c4c8cf';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++) {
      const v = Math.round(168 + rnd() * 68);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, 256, 1);
      const bv = Math.round(108 + rnd() * 42);
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(0, y, 256, 1);
    }
    // Nhấn nhẹ đường rãnh phay nhôm định hình ngang
    ctx.fillStyle = 'rgba(30,41,59,0.28)';
    ctx.fillRect(0, 124, 256, 8);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 124, 256, 8);
  }

  // Powder-coat industrial metal micro-speckle roughness (256x256)
  const cPow = _mkCanvas(256, 256);
  if (cPow) {
    const ctx = cPow.getContext('2d');
    const rnd = _seededRand(9191);
    ctx.fillStyle = '#a4a4a4';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3600; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      const v = Math.round(132 + rnd() * 76);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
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
    brushedRoughMap: _makeTex(THREE, cAl, { repeat: [2, 2] }),
    brushedBumpMap: _makeTex(THREE, cAlBump, { repeat: [2, 2] }),
    powderRoughMap: _makeTex(THREE, cPow, { repeat: [3, 3] }),
    esdBeltColorMap: _makeTex(THREE, cBelt, { srgb: true, repeat: [4, 1] }),
    esdBeltBumpMap: _makeTex(THREE, cBeltBump, { repeat: [4, 1] })
  };
}

/**
 * 2. Tường Panel Phòng Sạch EPS (khe ghép dọc 1.2m + dải chân tường AO mềm)
 */
function buildCleanroomWallMaps(THREE, isLight = true) {
  const c = _mkCanvas(512, 512);
  const bc = _mkCanvas(512, 512);
  if (c && bc) {
    const ctx = c.getContext('2d');
    const bctx = bc.getContext('2d');
    const baseHex = isLight ? '#f2f4f7' : '#d8e0ea';
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 512);

    // Chuyển sắc nhẹ tạo chiều sâu chiếu sáng phòng sạch (đỉnh sáng hơn, chân tường có bóng AO nhẹ)
    const vGrad = ctx.createLinearGradient(0, 0, 0, 512);
    vGrad.addColorStop(0.0, 'rgba(255,255,255,0.12)');
    vGrad.addColorStop(0.75, 'rgba(0,0,0,0.00)');
    vGrad.addColorStop(0.93, 'rgba(15,23,42,0.08)');
    vGrad.addColorStop(1.0, 'rgba(15,23,42,0.22)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, 512, 512);

    bctx.fillStyle = '#848484';
    bctx.fillRect(0, 0, 512, 512);

    // Khe ghép đứng giữa 2 tấm panel EPS (mỗi 256px = ~1.2m ngoài thực tế)
    for (const sx of [0, 256]) {
      ctx.fillStyle = isLight ? 'rgba(100,116,139,0.26)' : 'rgba(30,41,59,0.42)';
      ctx.fillRect(sx, 0, 4, 512);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(sx + 4, 0, 2, 512);

      bctx.fillStyle = '#242424';
      bctx.fillRect(sx, 0, 5, 512);
    }

    // Đường nẹp ngang thanh nhôm bảo vệ ở cao độ ~1.05m
    ctx.fillStyle = 'rgba(148,163,184,0.28)';
    ctx.fillRect(0, 355, 512, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(0, 353, 512, 2);
    bctx.fillStyle = '#b4b4b4';
    bctx.fillRect(0, 354, 512, 8);
  }
  return {
    map: _makeTex(THREE, c, { srgb: true, repeat: [1, 1] }),
    bumpMap: _makeTex(THREE, bc, { repeat: [1, 1] })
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
 * 5. Mặt trên bo mạch PCB nguồn chi tiết (mạch đồng vàng, silkscreen, chân linh kiện)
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
      // Nền mặt nạ hàn xanh lục PCB chuẩn SMT
      ctx.fillStyle = variant === 'smt' ? '#14532d' : '#166534';
      ctx.fillRect(0, 0, 256, 256);

      // Viền khung silkscreen trắng & lỗ vít 4 góc mạ vàng
      ctx.strokeStyle = 'rgba(241,245,249,0.55)';
      ctx.lineWidth = 3;
      ctx.strokeRect(10, 10, 236, 236);
      for (const [gx, gy] of [[20, 20], [236, 20], [20, 236], [236, 236]]) {
        ctx.fillStyle = '#eab308';
        ctx.beginPath(); ctx.arc(gx, gy, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(gx, gy, 3.2, 0, Math.PI * 2); ctx.fill();
      }

      // Đường mạch đồng xanh sáng + pad hàn vàng
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 12; i++) {
        const y = 34 + i * 16;
        ctx.beginPath();
        ctx.moveTo(24, y);
        ctx.lineTo(95 + (i % 3) * 18, y);
        ctx.lineTo(118 + (i % 3) * 18, y + 10);
        ctx.lineTo(228, y + 10);
        ctx.stroke();
      }

      // Các khối IC đen, chân mạ thiếc, tụ SMD
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(40, 42, 54, 48);
      ctx.fillRect(142, 134, 62, 52);
      ctx.fillStyle = '#cbd5e1';
      for (let k = 0; k < 6; k++) {
        ctx.fillRect(34, 46 + k * 7, 6, 3);
        ctx.fillRect(94, 46 + k * 7, 6, 3);
        ctx.fillRect(146 + k * 9, 128, 4, 6);
        ctx.fillRect(146 + k * 9, 186, 4, 6);
      }

      // Đế khu biến áp vàng & chân connector mép
      ctx.fillStyle = '#eab308';
      for (let k = 0; k < 10; k++) {
        ctx.fillRect(46 + k * 14, 224, 9, 16);
      }
      if (variant === 'psu') {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(138, 42, 68, 56);
        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = 3;
        ctx.strokeRect(138, 42, 68, 56);
      }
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
 * Trả về trọn bộ tài nguyên PBR & Decal dùng chung (tạo 1 lần duy nhất cho mỗi instance THREE)
 */
export function getStudioPbrTextures(THREE) {
  if (!THREE) return {};
  let pool = _studioPoolCache.get(THREE);
  if (pool) return pool;

  const mech = buildMechanicalMaps(THREE);
  const wallLight = buildCleanroomWallMaps(THREE, true);
  const wallDark = buildCleanroomWallMaps(THREE, false);
  const glows = buildGlowTextures(THREE);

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
    ...glows
  };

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
