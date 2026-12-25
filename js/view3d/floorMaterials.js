// ==========================================================================
// Vật liệu Mặt Sàn PBR Theo Đúng Đơn Vị Milimet Thật (Không tốn thêm đa giác trên i5!)
// Hỗ trợ:
// 1. Sàn Ô Gạch tùy chỉnh cỡ W × L bất kỳ (600x600, 800x800, x × y...)
// 2. Sàn Sơn Tĩnh Điện Epoxy (ESD Glossy + Lưới đồng tiếp địa)
// 3. Sàn Kim Loại Chống Trượt (Tôn nhám gân lá liễu Diamond Checker Plate + BumpMap)
// 4. Sàn Bê Tông Công Nghiệp & Sàn Gỗ
// 5. Tự động khoét lỗ thông sàn (Stairwell Cutout) tại đầu cầu thang tầng dưới đi lên!
// ==========================================================================

import { degToRad, getSlabPolys, pointInRing2D, isTrashChutePart, resolveTrashChuteSpan } from '../core/snap.js';
import { isElevatorPart } from '../core/assetContract.js';

const MM = 0.001;
const MAX_FLOOR_CACHE_ENTRIES = 12;

function _tagSharedGpu(obj) {
  if (!obj) return obj;
  obj.userData = { ...(obj.userData || {}), _sharedCached: true };
  return obj;
}

export class FloorMaterialSystem {
  constructor(THREE, maxCacheEntries = MAX_FLOOR_CACHE_ENTRIES) {
    this.THREE = THREE;
    this.maxCacheEntries = Math.max(1, Math.min(MAX_FLOOR_CACHE_ENTRIES, Number(maxCacheEntries) || MAX_FLOOR_CACHE_ENTRIES));
    this.patternCache = new Map(); // surface|color -> { mapCanvas, normalCanvas, roughCanvas, matProps }
    this.slabMatCache = new Map(); // cacheKey -> { material, mapTex, normTex, roughTex }
    this._sideMats = null;
    this._rimMats = null;
  }

  _buildBasePattern(surface, hexColor) {
    const key = `${surface}|${String(hexColor || '#cbd5e1').toLowerCase()}`;
    if (this.patternCache.has(key)) {
      const hit = this.patternCache.get(key);
      this.patternCache.delete(key);
      this.patternCache.set(key, hit);
      return hit;
    }

    const THREE = this.THREE;
    const S = 512;
    const sc = S / 256;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const g = c.getContext('2d');

    const bc = document.createElement('canvas');
    bc.width = S;
    bc.height = S;
    const bg = bc.getContext('2d');
    bg.fillStyle = '#808080';
    bg.fillRect(0, 0, S, S);

    // RoughnessMap canvas (R=G=B: càng tối càng bóng satin phản chiếu đèn trần, càng sáng càng lì mờ)
    const rc = document.createElement('canvas');
    rc.width = S;
    rc.height = S;
    const rg = rc.getContext('2d');
    rg.fillStyle = '#909090';
    rg.fillRect(0, 0, S, S);

    // Tạo hạt vân vi mô PBR xác định (deterministic) để bề mặt sàn có độ sâu như bê tông/epoxy thật!
    const paintMicroGrain = (ctx2, bumpCtx, roughCtx, count, alphaDark, alphaLight, maxR = 1.4) => {
      let seed = 1337;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
      };
      for (let i = 0; i < count; i++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const r = 0.6 + rnd() * maxR;
        const isLight = rnd() > 0.5;
        ctx2.fillStyle = isLight ? `rgba(255,255,255,${alphaLight})` : `rgba(8,14,24,${alphaDark})`;
        ctx2.fillRect(x, y, r, r);
        if (bumpCtx) {
          bumpCtx.fillStyle = isLight ? 'rgba(205,205,205,0.20)' : 'rgba(72,72,72,0.20)';
          bumpCtx.fillRect(x, y, r, r);
        }
        if (roughCtx) {
          roughCtx.fillStyle = isLight ? 'rgba(220,220,220,0.16)' : 'rgba(60,60,60,0.16)';
          roughCtx.fillRect(x, y, r * 1.4, r * 1.4);
        }
      }
    };

    const baseCol = new THREE.Color(hexColor || '#cbd5e1');
    const fillCss = `#${baseCol.getHexString()}`;
    const darkCss = `#${baseCol.clone().offsetHSL(0, 0, -0.14).getHexString()}`;
    const lightCss = `#${baseCol.clone().offsetHSL(0, 0, 0.08).getHexString()}`;

    let matProps = { roughness: 0.58, metalness: 0.06, normalScale: 0.42, envMapIntensity: 0.75 };

    if (surface === 'tile') {
      // 1 Ô gạch men/granite 512x512 chuẩn Studio: cạnh vát bắt sáng nhẹ, hạt khoáng mịn & ron gạch chìm lì sâu
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#5a5a5a';
      rg.fillRect(0, 0, S, S);

      const grad = g.createLinearGradient(0, 0, S, S);
      grad.addColorStop(0.0, 'rgba(255,255,255,0.075)');
      grad.addColorStop(0.48, 'rgba(0,0,0,0.018)');
      grad.addColorStop(1.0, 'rgba(255,255,255,0.045)');
      g.fillStyle = grad;
      g.fillRect(9, 9, S - 18, S - 18);

      // Subtle granite/ceramic mineral clouding
      const cloud = g.createRadialGradient(S * 0.34, S * 0.30, 18, S * 0.5, S * 0.5, S * 0.68);
      cloud.addColorStop(0.0, 'rgba(255,255,255,0.032)');
      cloud.addColorStop(0.65, 'rgba(15,23,42,0.018)');
      cloud.addColorStop(1.0, 'rgba(255,255,255,0.014)');
      g.fillStyle = cloud;
      g.fillRect(9, 9, S - 18, S - 18);

      paintMicroGrain(g, bg, rg, 760, 0.022, 0.025, 1.5);

      // Beveled tile edge catchlight (bright top/left chamfer, shaded bottom/right lip)
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(8, S - 8);
      g.lineTo(8, 8);
      g.lineTo(S - 8, 8);
      g.stroke();

      g.strokeStyle = 'rgba(15,23,42,0.16)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(S - 8, 8);
      g.lineTo(S - 8, S - 8);
      g.lineTo(8, S - 8);
      g.stroke();

      // Deep matte grout seam around perimeter
      g.strokeStyle = darkCss;
      g.lineWidth = 10;
      g.strokeRect(0, 0, S, S);
      g.strokeStyle = 'rgba(15,23,42,0.26)';
      g.lineWidth = 4;
      g.strokeRect(0, 0, S, S);

      // Crisp beveled tile heightmap: raised flat face -> chamfer lip -> deep grout recess
      bg.fillStyle = '#e0e0e0';
      bg.fillRect(9, 9, S - 18, S - 18);
      bg.strokeStyle = '#aeaeae';
      bg.lineWidth = 4;
      bg.strokeRect(7, 7, S - 14, S - 14);
      bg.strokeStyle = '#181818';
      bg.lineWidth = 10;
      bg.strokeRect(0, 0, S, S);

      rg.strokeStyle = '#f2f2f2'; // Ron gạch nhám lì hoàn toàn
      rg.lineWidth = 13;
      rg.strokeRect(0, 0, S, S);

      matProps = { roughness: 0.56, metalness: 0.04, normalScale: 0.48, envMapIntensity: 0.50 };
    } else if (surface === 'epoxy_esd') {
      // Sàn sơn tĩnh điện Epoxy Satin-Matte 512x512 phòng sạch: mịn kiến trúc, biến thiên vi mô dịu mắt không chói lóa
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#929292';
      rg.fillRect(0, 0, S, S);

      // Multi-scale subtle satin sheen variation (zero harsh glare hotspots)
      const sheenA = g.createRadialGradient(S * 0.32, S * 0.34, 24, S * 0.5, S * 0.5, S * 0.72);
      sheenA.addColorStop(0.0, 'rgba(255, 255, 255, 0.032)');
      sheenA.addColorStop(0.58, 'rgba(255, 255, 255, 0.006)');
      sheenA.addColorStop(1.0, 'rgba(0, 0, 0, 0.022)');
      g.fillStyle = sheenA;
      g.fillRect(0, 0, S, S);

      const sheenB = g.createRadialGradient(S * 0.74, S * 0.68, 16, S * 0.68, S * 0.66, S * 0.44);
      sheenB.addColorStop(0.0, 'rgba(255, 255, 255, 0.018)');
      sheenB.addColorStop(1.0, 'rgba(0, 0, 0, 0.012)');
      g.fillStyle = sheenB;
      g.fillRect(0, 0, S, S);

      const rVarA = rg.createRadialGradient(S * 0.30, S * 0.38, 22, S * 0.5, S * 0.5, S * 0.72);
      rVarA.addColorStop(0.0, 'rgba(116, 116, 116, 0.24)');
      rVarA.addColorStop(1.0, 'rgba(174, 174, 174, 0.20)');
      rg.fillStyle = rVarA;
      rg.fillRect(0, 0, S, S);

      const rVarB = rg.createRadialGradient(S * 0.72, S * 0.28, 18, S * 0.70, S * 0.32, S * 0.42);
      rVarB.addColorStop(0.0, 'rgba(128, 128, 128, 0.16)');
      rVarB.addColorStop(1.0, 'rgba(162, 162, 162, 0.14)');
      rg.fillStyle = rVarB;
      rg.fillRect(0, 0, S, S);

      paintMicroGrain(g, null, rg, 920, 0.011, 0.012, 1.2);

      // Khe giãn nở sắc nét kèm gờ vát nhẹ chuẩn phòng sạch điện tử
      g.strokeStyle = 'rgba(255, 255, 255, 0.13)';
      g.lineWidth = 1.5;
      g.strokeRect(4, 4, S - 8, S - 8);
      g.strokeStyle = 'rgba(15, 23, 42, 0.28)';
      g.lineWidth = 3.0;
      g.strokeRect(1.5, 1.5, S - 3, S - 3);

      // Lưới đồng tiếp địa ESD mảnh tinh tế
      g.strokeStyle = 'rgba(226, 232, 240, 0.075)';
      g.setLineDash([10, 12]);
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(S * 0.5, 0); g.lineTo(S * 0.5, S);
      g.moveTo(0, S * 0.5); g.lineTo(S, S * 0.5);
      g.stroke();
      g.setLineDash([]);

      // Subtle recessed expansion joint normal/bump lip
      bg.strokeStyle = '#9c9c9c';
      bg.lineWidth = 5;
      bg.strokeRect(4, 4, S - 8, S - 8);
      bg.strokeStyle = '#2a2a2a';
      bg.lineWidth = 3.5;
      bg.strokeRect(1.5, 1.5, S - 3, S - 3);

      rg.strokeStyle = '#eeeeee';
      rg.lineWidth = 5;
      rg.strokeRect(1.5, 1.5, S - 3, S - 3);

      matProps = { roughness: 0.56, metalness: 0.03, normalScale: 0.26, envMapIntensity: 0.48 };
    } else if (surface === 'checker_metal' || surface === 'metal_plate') {
      // Sàn Kim Loại Chống Trượt 512x512 (Tôn nhám gân lá liễu 45° / 135° sắc nét)
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      bg.fillStyle = '#555555';
      bg.fillRect(0, 0, S, S);
      rg.fillStyle = '#888888';
      rg.fillRect(0, 0, S, S);
      paintMicroGrain(g, null, rg, 640, 0.024, 0.024, 1.4);

      const drawLug = (ctx2, cx, cy, angle, col, rx = 19 * sc, ry = 5.5 * sc) => {
        ctx2.save();
        ctx2.translate(cx, cy);
        ctx2.rotate(angle);
        ctx2.fillStyle = col;
        ctx2.beginPath();
        ctx2.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx2.fill();
        ctx2.restore();
      };

      const step = 64 * sc;
      const off = 6 * sc;
      for (let y = 32 * sc; y < S; y += step) {
        for (let x = 32 * sc; x < S; x += step) {
          const odd = (((x / step) | 0) + ((y / step) | 0)) % 2 === 0;
          const ang = odd ? Math.PI / 4 : -Math.PI / 4;
          drawLug(g, x - off, y - off, ang, lightCss);
          drawLug(g, x + off, y + off, ang, lightCss);
          drawLug(g, x - off, y - off, ang, 'rgba(255,255,255,0.22)', 14 * sc, 2.2 * sc);
          drawLug(g, x + off, y + off, ang, 'rgba(255,255,255,0.22)', 14 * sc, 2.2 * sc);
          drawLug(bg, x - off, y - off, ang, '#ffffff');
          drawLug(bg, x + off, y + off, ang, '#ffffff');
          drawLug(rg, x - off, y - off, ang, '#2c2c2c');
          drawLug(rg, x + off, y + off, ang, '#2c2c2c');
        }
      }
      g.strokeStyle = darkCss;
      g.lineWidth = 2.5 * sc;
      g.strokeRect(0, 0, S, S);
      bg.strokeStyle = '#242424';
      bg.lineWidth = 3 * sc;
      bg.strokeRect(0, 0, S, S);
      rg.strokeStyle = '#dcdcdc';
      rg.lineWidth = 3.5 * sc;
      rg.strokeRect(0, 0, S, S);

      matProps = { roughness: 0.44, metalness: 0.80, normalScale: 0.95, envMapIntensity: 1.02 };
    } else if (surface === 'wood') {
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#7c7c7c';
      rg.fillRect(0, 0, S, S);
      paintMicroGrain(g, bg, rg, 1080, 0.036, 0.028, 2.2);
      g.fillStyle = darkCss;
      g.fillRect(0, 0, 4 * sc, S);
      g.fillRect(S * 0.5, 0, 3 * sc, S);
      g.fillRect(0, S * 0.5, S * 0.5, 2.5 * sc);
      g.fillRect(S * 0.5, S - 3 * sc, S * 0.5, 3 * sc);
      bg.strokeStyle = '#222222';
      bg.lineWidth = 4 * sc;
      bg.strokeRect(0, 0, S * 0.5, S * 0.5);
      bg.strokeRect(S * 0.5, S * 0.5, S * 0.5, S * 0.5);
      rg.strokeStyle = '#e0e0e0';
      rg.lineWidth = 5 * sc;
      rg.strokeRect(0, 0, S * 0.5, S * 0.5);
      rg.strokeRect(S * 0.5, S * 0.5, S * 0.5, S * 0.5);
      matProps = { roughness: 0.62, metalness: 0.04, normalScale: 0.50, envMapIntensity: 0.65 };
    } else {
      // Sàn bê tông xoa bóng công nghiệp 512x512 chuẩn Studio
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#a0a0a0';
      rg.fillRect(0, 0, S, S);

      const trowel = g.createRadialGradient(S * 0.42, S * 0.36, 28, S * 0.5, S * 0.5, S * 0.72);
      trowel.addColorStop(0.0, 'rgba(255,255,255,0.04)');
      trowel.addColorStop(0.6, 'rgba(15,23,42,0.015)');
      trowel.addColorStop(1.0, 'rgba(15,23,42,0.035)');
      g.fillStyle = trowel;
      g.fillRect(0, 0, S, S);

      paintMicroGrain(g, bg, rg, 2200, 0.048, 0.040, 2.2);

      g.strokeStyle = 'rgba(255,255,255,0.12)';
      g.lineWidth = 1.5;
      g.strokeRect(4, 4, S - 8, S - 8);
      g.strokeStyle = 'rgba(10, 16, 26, 0.38)';
      g.lineWidth = 2.5 * sc;
      g.strokeRect(0, 0, S, S);
      bg.strokeStyle = '#9a9a9a';
      bg.lineWidth = 5;
      bg.strokeRect(4, 4, S - 8, S - 8);
      bg.strokeStyle = '#222222';
      bg.lineWidth = 3 * sc;
      bg.strokeRect(0, 0, S, S);
      rg.strokeStyle = '#eeeeee';
      rg.lineWidth = 4 * sc;
      rg.strokeRect(0, 0, S, S);
      matProps = { roughness: 0.72, metalness: 0.05, normalScale: 0.54, envMapIntensity: 0.58 };
    }

    // Chuyển heightmap (bc) -> Tangent-Space NormalMap sắc nét bằng bộ lọc Sobel 3x3
    const nc = this._heightToNormalCanvas(bc, 2.4);

    const rec = { mapCanvas: c, normalCanvas: nc, roughCanvas: rc, matProps };
    while (this.patternCache.size >= this.maxCacheEntries) {
      const oldestKey = this.patternCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.patternCache.delete(oldestKey);
    }
    this.patternCache.set(key, rec);
    return rec;
  }

  _heightToNormalCanvas(heightCanvas, strength = 2.0) {
    const W = heightCanvas.width;
    const H = heightCanvas.height;
    const src = heightCanvas.getContext('2d').getImageData(0, 0, W, H).data;
    const outC = document.createElement('canvas');
    outC.width = W;
    outC.height = H;
    const outCtx = outC.getContext('2d');
    const outImg = outCtx.createImageData(W, H);
    const dst = outImg.data;
    const hAt = (x, y) => src[(((y + H) % H) * W + ((x + W) % W)) * 4] / 255.0;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const tl = hAt(x - 1, y - 1), t = hAt(x, y - 1), tr = hAt(x + 1, y - 1);
        const l  = hAt(x - 1, y),                        r  = hAt(x + 1, y);
        const bl = hAt(x - 1, y + 1), b = hAt(x, y + 1), br = hAt(x + 1, y + 1);
        const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
        const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
        const inv = 1.0 / Math.hypot(dx, dy, 1.0);
        const p = (y * W + x) * 4;
        dst[p]     = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
        dst[p + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
        dst[p + 2] = Math.round(((1.0 * inv) * 0.5 + 0.5) * 255);
        dst[p + 3] = 255;
      }
    }
    outCtx.putImageData(outImg, 0, 0);
    return outC;
  }

  _disposeSlabCacheEntry(entry) {
    if (!entry) return;
    for (const tex of [entry.mapTex, entry.normTex, entry.roughTex]) {
      if (tex) {
        if (tex.userData) tex.userData._sharedCached = false;
        tex.dispose?.();
      }
    }
    if (entry.material) {
      if (entry.material.userData) entry.material.userData._sharedCached = false;
      entry.material.dispose?.();
    }
  }

  _getSideMaterial(isSelected = false) {
    const THREE = this.THREE;
    if (!this._sideMats) {
      this._sideMats = {
        normal: _tagSharedGpu(new THREE.MeshStandardMaterial({
          color: '#182232',
          roughness: 0.72,
          metalness: 0.12
        })),
        selected: _tagSharedGpu(new THREE.MeshStandardMaterial({
          color: '#0369a1',
          roughness: 0.72,
          metalness: 0.12
        }))
      };
    }
    return isSelected ? this._sideMats.selected : this._sideMats.normal;
  }

  _getRimMaterial(isSelected = false) {
    const THREE = this.THREE;
    if (!this._rimMats) {
      this._rimMats = {
        normal: _tagSharedGpu(new THREE.LineBasicMaterial({ color: 0x334155 })),
        selected: _tagSharedGpu(new THREE.LineBasicMaterial({ color: 0x38bdf8 }))
      };
    }
    return isSelected ? this._rimMats.selected : this._rimMats.normal;
  }

  dispose() {
    for (const entry of this.slabMatCache.values()) {
      this._disposeSlabCacheEntry(entry);
    }
    this.slabMatCache.clear();
    this.patternCache.clear();
    if (this._sideMats) {
      for (const m of Object.values(this._sideMats)) {
        if (!m) continue;
        if (m.userData) m.userData._sharedCached = false;
        m.dispose?.();
      }
      this._sideMats = null;
    }
    if (this._rimMats) {
      for (const m of Object.values(this._rimMats)) {
        if (!m) continue;
        if (m.userData) m.userData._sharedCached = false;
        m.dispose?.();
      }
      this._rimMats = null;
    }
  }

  /**
   * Tạo vật liệu cho 1 tấm sàn (Slab) qua bộ đệm LRU giới hạn <= 12 mục,
   * đánh dấu _sharedCached = true và giải phóng mục bị loại sạch VRAM.
   */
  createSlabMaterial(slab = {}, isSelected = false, isExtrudedMmUV = false) {
    const THREE = this.THREE;
    const surface = slab?.surface || 'tile';
    const hexColor = slab?.color || '#cbd5e1';

    // Kích thước thực tế (mm) của 1 chu kỳ hoa văn
    let periodX = slab?.tileW || 600;
    let periodY = slab?.tileL || 600;
    if (surface === 'checker_metal' || surface === 'metal_plate') { periodX = 240; periodY = 240; }
    else if (surface === 'epoxy_esd') { periodX = 3000; periodY = 3000; }
    else if (surface === 'concrete') { periodX = 6000; periodY = 6000; }
    else if (surface === 'wood') { periodX = 400; periodY = 1200; }

    let repX;
    let repY;
    if (isExtrudedMmUV) {
      const pxM = Math.max(0.1, periodX * MM);
      const pyM = Math.max(0.1, periodY * MM);
      repX = 1 / pxM;
      repY = 1 / pyM;
    } else {
      repX = Math.max(1, (Number(slab?.w) || 0) / Math.max(50, periodX));
      repY = Math.max(1, (Number(slab?.d) || 0) / Math.max(50, periodY));
    }

    const cacheKey = `${surface}|${String(hexColor).toLowerCase()}|${repX.toFixed(2)}|${repY.toFixed(2)}|${isSelected ? 1 : 0}|${isExtrudedMmUV ? 1 : 0}`;
    if (this.slabMatCache.has(cacheKey)) {
      const hit = this.slabMatCache.get(cacheKey);
      this.slabMatCache.delete(cacheKey);
      this.slabMatCache.set(cacheKey, hit);
      return hit.material;
    }

    const pat = this._buildBasePattern(surface, hexColor);

    const mapTex = _tagSharedGpu(new THREE.CanvasTexture(pat.mapCanvas));
    mapTex.wrapS = THREE.RepeatWrapping;
    mapTex.wrapT = THREE.RepeatWrapping;
    mapTex.colorSpace = THREE.SRGBColorSpace;
    mapTex.repeat.set(repX, repY);
    mapTex.anisotropy = 4;

    const normTex = _tagSharedGpu(new THREE.CanvasTexture(pat.normalCanvas));
    normTex.wrapS = THREE.RepeatWrapping;
    normTex.wrapT = THREE.RepeatWrapping;
    normTex.repeat.set(repX, repY);
    normTex.anisotropy = 4;

    const roughTex = _tagSharedGpu(new THREE.CanvasTexture(pat.roughCanvas));
    roughTex.wrapS = THREE.RepeatWrapping;
    roughTex.wrapT = THREE.RepeatWrapping;
    roughTex.repeat.set(repX, repY);
    roughTex.anisotropy = 4;

    const nScale = pat.matProps.normalScale ?? 0.45;
    const mat = _tagSharedGpu(new THREE.MeshStandardMaterial({
      map: mapTex,
      normalMap: normTex,
      normalScale: new THREE.Vector2(nScale, nScale),
      roughnessMap: roughTex,
      roughness: pat.matProps.roughness,
      metalness: pat.matProps.metalness,
      envMapIntensity: pat.matProps.envMapIntensity ?? 0.78,
      emissive: isSelected ? new THREE.Color('#0284c7') : new THREE.Color(0x000000),
      emissiveIntensity: isSelected ? 0.35 : 0
    }));

    while (this.slabMatCache.size >= this.maxCacheEntries) {
      const oldestKey = this.slabMatCache.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.slabMatCache.get(oldestKey);
      this.slabMatCache.delete(oldestKey);
      this._disposeSlabCacheEntry(evicted);
    }

    this.slabMatCache.set(cacheKey, { material: mat, mapTex, normTex, roughTex });
    return mat;
  }

  /**
   * Dựng Mesh tấm sàn 3D (tự động khoét lỗ thông sàn nếu có Cầu thang từ tầng dưới đi lên!)
   */
  buildSlabMesh(slab, levelElevationMm = 0, visualElevationMm = 0, allParts = [], allLevels = [], isSelected = false) {
    const THREE = this.THREE;
    const thickM = (slab.thickness || 160) * MM;
    const yTopM = visualElevationMm * MM;
    const isRaisedLanding = (Number(slab.z) || 0) > 350;

    // Tìm các cầu thang & thang máy chở hàng ở tầng thấp hơn có đỉnh/giếng thang vươn tới tầng này để khoét lỗ thông sàn
    const holes = [];
    if (levelElevationMm > 300 && Array.isArray(allParts) && allParts.length > 0) {
      let sortedLvs = null;
      for (let i = 0, n = allParts.length; i < n; i++) {
        const p = allParts[i];
        if (!p) continue;
        const sh = p.shape;
        const isChute = isTrashChutePart(p);
        if (
          sh !== 'stairs' &&
          sh !== 'stairs_l' &&
          sh !== 'stairs_u' &&
          sh !== 'elevator' &&
          !(isChute && p.cutsUpperSlab !== false) &&
          !p.cutsUpperSlab &&
          p.assetId !== 'FAC_FREIGHT_ELEVATOR_01' &&
          !p.traits?.elevator &&
          !p.contract?.traits?.elevator
        ) {
          continue;
        }
        if (isChute && p.cutsUpperSlab === false) continue;
        const isElev =
          sh === 'elevator' ||
          p.assetId === 'FAC_FREIGHT_ELEVATOR_01' ||
          Boolean(p.traits?.elevator || p.contract?.traits?.elevator) ||
          isElevatorPart(p);
        // Thang máy khoét đúng lòng giếng cabin; Cầu trượt xả rác khoét đúng cổ ống / miệng nạp
        const chuteStyle = isChute ? (p.chuteStyle || 'inclined_tube') : '';
        const isOutdoorChute = isChute && (
          chuteStyle === 'outdoor_round' ||
          chuteStyle === 'outdoor_box' ||
          chuteStyle === 'outdoor_canopy' ||
          chuteStyle === 'outdoor_facade'
        );
        if (isOutdoorChute && p.cutsUpperSlab !== true) continue;
        const isSlopedChute = isChute && (chuteStyle === 'inclined_tube' || chuteStyle === 'open_u_trough');
        const hasChutePath = isChute && Array.isArray(p.chutePath) && p.chutePath.length >= 2;
        const outdoorHalf = isOutdoorChute
          ? Math.max(420, Math.round((Number(p.chuteDiameterMm) || 600) * 0.72))
          : 0;
        let chuteLocalOffX = 0;
        let chuteLocalOffY = 0;
        if (isChute) {
          if (hasChutePath) {
            chuteLocalOffX = Number(p.chutePath[0]?.dx) || 0;
            chuteLocalOffY = Number(p.chutePath[0]?.dy) || 0;
          } else if (isOutdoorChute) {
            chuteLocalOffX = -(Number(p.l) || 4200) * 0.40;
          } else {
            chuteLocalOffX = chuteStyle === 'open_u_trough'
              ? -(Number(p.l) || 3200) * 0.30
              : chuteStyle === 'inclined_tube'
                ? -(Number(p.l) || 2800) * 0.28
                : 0;
          }
        }
        const hl = isElev
          ? Math.max(900, p.l * 0.415)
          : isChute
            ? (isOutdoorChute
                ? outdoorHalf
                : isSlopedChute
                  ? Math.max(440, Math.min(720, p.l * 0.34))
                  : chuteStyle === 'dual_sorted'
                    ? Math.max(520, Math.min(820, p.l * 0.44))
                    : chuteStyle === 'spiral_chute'
                      ? Math.max(680, Math.min(920, p.l * 0.46))
                      : Math.max(380, Math.min(560, p.l * 0.38)))
            : p.l * 0.5;
        const hw = isElev
          ? Math.max(1000, p.w * 0.445)
          : isChute
            ? (isOutdoorChute
                ? outdoorHalf
                : chuteStyle === 'spiral_chute'
                  ? Math.max(680, Math.min(920, p.w * 0.46))
                  : Math.max(380, Math.min(600, p.w * 0.42)))
            : p.w * 0.5;
        const rad0 = degToRad(p.rotDeg || 0);
        const cxWorld = p.x + chuteLocalOffX * Math.cos(rad0) - chuteLocalOffY * Math.sin(rad0);
        const cyWorld = p.y + chuteLocalOffX * Math.sin(rad0) + chuteLocalOffY * Math.cos(rad0);
        const inX = cxWorld >= slab.x - hl && cxWorld <= slab.x + slab.w + hl;
        const inY = cyWorld >= slab.y - hw && cyWorld <= slab.y + slab.d + hw;
        if (!inX || !inY) continue;

        if (!sortedLvs) {
          sortedLvs = [...(allLevels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
        }
        const pLvIdx = sortedLvs.findIndex(l => l.id === (p.levelId || 'lv-1'));
        const pLv = pLvIdx >= 0 ? sortedLvs[pLvIdx] : null;
        const partBase = (pLv ? pLv.elevation : 0) + (p.z || 0);
        let cutsThisLevel = false;
        if (isElev) {
          let targetLv = p.targetLevelId
            ? sortedLvs.find(l => l.id === p.targetLevelId && l.id !== pLv?.id)
            : null;
          if (!targetLv && pLvIdx >= 0 && sortedLvs.length > 1) {
            targetLv = sortedLvs[pLvIdx + 1] || sortedLvs[pLvIdx - 1] || null;
          }
          if (targetLv) {
            const lowElev = Math.min(pLv?.elevation || 0, targetLv.elevation || 0);
            const highElev = Math.max(pLv?.elevation || 0, targetLv.elevation || 0);
            cutsThisLevel = levelElevationMm > lowElev + 300 && levelElevationMm <= highElev + 300;
          }
        } else if (isChute) {
          const span = resolveTrashChuteSpan(p, sortedLvs);
          cutsThisLevel = levelElevationMm > span.baseElevMm + 300 && levelElevationMm <= span.topElevMm + 300;
        } else {
          // Tấm chiếu nghỉ / hành lang nâng cao (slab.z > 350mm): chỉ khoét lỗ khi cầu thang đâm xuyên hẳn qua cao độ sàn
          const stairTop = partBase + p.h;
          cutsThisLevel = isRaisedLanding
            ? (partBase < levelElevationMm - 300 && stairTop > levelElevationMm + 300)
            : (partBase < levelElevationMm - 300 && Math.abs(stairTop - levelElevationMm) <= 700);
        }
        if (cutsThisLevel) {
          // Tính 4 góc lỗ thông sàn theo tọa độ mặt bằng (mm) rồi đổi sang local của slab
          const c = Math.cos(rad0), s = Math.sin(rad0);
          const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([lx, ly]) => ({
            x: (cxWorld + lx * c - ly * s - slab.x) * MM,
            y: -(cyWorld + lx * s + ly * c - slab.y) * MM
          }));
          holes.push({ pts, cxMm: cxWorld, cyMm: cyWorld });
        }
      }
    }

    const group = new THREE.Group();
    group.userData.slabId = slab.id;

    const sw = slab.w * MM;
    const sd = slab.d * MM;
    const rimMat = this._getRimMaterial(isSelected);
    const hasCustomPolys = Array.isArray(slab.polys) && slab.polys.length > 0;

    if (hasCustomPolys || holes.length > 0) {
      // Dựng khối ExtrudeGeometry theo đúng biên đa giác thực tế (slab.polys + lỗ khoét cầu thang/thang máy) kèm đường viền chu vi
      const polys = getSlabPolys(slab);
      const mat = this.createSlabMaterial(slab, isSelected, true);
      const yRim = yTopM + 0.004;

      const addRingBorderLine = (ringMm) => {
        if (!Array.isArray(ringMm) || ringMm.length < 3) return;
        const linePts = [];
        for (let i = 0; i < ringMm.length; i++) {
          const pt = ringMm[i];
          linePts.push(new THREE.Vector3(pt[0] * MM, yRim, pt[1] * MM));
        }
        linePts.push(new THREE.Vector3(ringMm[0][0] * MM, yRim, ringMm[0][1] * MM));
        const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
        group.add(new THREE.Line(lineGeo, rimMat));
      };

      for (const poly of polys) {
        if (!Array.isArray(poly?.outer) || poly.outer.length < 3) continue;
        let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
        const outerVecs = poly.outer.map(pt => {
          const lx = (pt[0] - slab.x) * MM;
          const ly = -(pt[1] - slab.y) * MM;
          if (lx < pMinX) pMinX = lx;
          if (lx > pMaxX) pMaxX = lx;
          if (ly < pMinY) pMinY = ly;
          if (ly > pMaxY) pMaxY = ly;
          return new THREE.Vector2(lx, ly);
        });
        const shape = new THREE.Shape(outerVecs);

        const subHoles = Array.isArray(poly.holes) ? poly.holes : [];
        for (const hRing of subHoles) {
          if (!Array.isArray(hRing) || hRing.length < 3) continue;
          const holeVecs = hRing.map(pt => new THREE.Vector2(
            (pt[0] - slab.x) * MM,
            -(pt[1] - slab.y) * MM
          ));
          shape.holes.push(new THREE.Path(holeVecs));
        }

        for (const h of holes) {
          if (!pointInRing2D(h.cxMm, h.cyMm, poly.outer)) continue;
          let inSubtractedHole = false;
          for (let j = 0; j < subHoles.length; j++) {
            if (pointInRing2D(h.cxMm, h.cyMm, subHoles[j])) {
              inSubtractedHole = true;
              break;
            }
          }
          if (inSubtractedHole) continue;
          // Clamp nhẹ vào trong hộp biên của đa giác để tránh lỗi cắt biên
          const minClampX = pMinX + 0.05;
          const maxClampX = Math.max(minClampX, pMaxX - 0.05);
          const minClampY = pMinY + 0.05;
          const maxClampY = Math.max(minClampY, pMaxY - 0.05);
          const clamped = h.pts.map(pt => new THREE.Vector2(
            Math.max(minClampX, Math.min(maxClampX, pt.x)),
            Math.max(minClampY, Math.min(maxClampY, pt.y))
          ));
          shape.holes.push(new THREE.Path(clamped));
        }

        const geo = new THREE.ExtrudeGeometry(shape, { depth: thickM, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(slab.x * MM, yTopM - thickM, slab.y * MM);
        mesh.receiveShadow = true;
        mesh.userData.slabId = slab.id;
        group.add(mesh);

        addRingBorderLine(poly.outer);
        for (const hRing of subHoles) {
          addRingBorderLine(hRing);
        }
      }
    } else {
      const topMat = this.createSlabMaterial(slab, isSelected, false);
      const sideMat = this._getSideMaterial(isSelected);
      const geo = new THREE.BoxGeometry(sw, thickM, sd);
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      mesh.position.set((slab.x + slab.w * 0.5) * MM, yTopM - thickM * 0.5, (slab.y + slab.d * 0.5) * MM);
      mesh.receiveShadow = true;
      mesh.userData.slabId = slab.id;
      group.add(mesh);

      // Viền chân đế kiến trúc mảnh tinh tế bao quanh tấm sàn (không làm chìm vạch vàng 5S)
      const borderPts = [
        new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, slab.y * MM + 0.04),
        new THREE.Vector3((slab.x + slab.w) * MM - 0.04, yTopM + 0.004, slab.y * MM + 0.04),
        new THREE.Vector3((slab.x + slab.w) * MM - 0.04, yTopM + 0.004, (slab.y + slab.d) * MM - 0.04),
        new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, (slab.y + slab.d) * MM - 0.04),
        new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, slab.y * MM + 0.04)
      ];
      const lineGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
      group.add(new THREE.Line(lineGeo, rimMat));
    }

    return group;
  }
}
