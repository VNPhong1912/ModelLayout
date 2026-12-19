// ==========================================================================
// Vật liệu Mặt Sàn PBR Theo Đúng Đơn Vị Milimet Thật (Không tốn thêm đa giác trên i5!)
// Hỗ trợ:
// 1. Sàn Ô Gạch tùy chỉnh cỡ W × L bất kỳ (600x600, 800x800, x × y...)
// 2. Sàn Sơn Tĩnh Điện Epoxy (ESD Glossy + Lưới đồng tiếp địa)
// 3. Sàn Kim Loại Chống Trượt (Tôn nhám gân lá liễu Diamond Checker Plate + BumpMap)
// 4. Sàn Bê Tông Công Nghiệp & Sàn Gỗ
// 5. Tự động khoét lỗ thông sàn (Stairwell Cutout) tại đầu cầu thang tầng dưới đi lên!
// ==========================================================================

import { degToRad } from '../core/snap.js';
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
    const S = 256;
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
        const r = 0.5 + rnd() * maxR;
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
      // 1 Ô gạch men/granite chuẩn Studio: mặt men satin bắt ánh đèn + đường mạch ron chìm sâu lì mờ
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#5a5a5a';
      rg.fillRect(0, 0, S, S);

      const grad = g.createLinearGradient(0, 0, S, S);
      grad.addColorStop(0, 'rgba(255,255,255,0.06)');
      grad.addColorStop(0.5, 'rgba(0,0,0,0.025)');
      grad.addColorStop(1, 'rgba(255,255,255,0.04)');
      g.fillStyle = grad;
      g.fillRect(5, 5, S - 10, S - 10);
      paintMicroGrain(g, null, rg, 220, 0.018, 0.020, 1.0);

      g.strokeStyle = darkCss;
      g.lineWidth = 5;
      g.strokeRect(0, 0, S, S);

      bg.fillStyle = '#dcdcdc';
      bg.fillRect(4, 4, S - 8, S - 8);
      bg.strokeStyle = '#1e1e1e';
      bg.lineWidth = 6;
      bg.strokeRect(0, 0, S, S);

      rg.strokeStyle = '#ececec'; // Ron gạch nhám lì hoàn toàn
      rg.lineWidth = 7;
      rg.strokeRect(0, 0, S, S);

      matProps = { roughness: 0.60, metalness: 0.04, normalScale: 0.45, envMapIntensity: 0.46 };
    } else if (surface === 'epoxy_esd') {
      // Sàn sơn tĩnh điện Epoxy Satin-Matte phòng sạch: sáng sạch, dịu mắt, tuyệt đối không chói vệt đèn khi quay camera
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#9c9c9c';
      rg.fillRect(0, 0, S, S);

      const sheen = g.createRadialGradient(S * 0.35, S * 0.35, 10, S * 0.5, S * 0.5, S * 0.72);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.035)');
      sheen.addColorStop(1, 'rgba(0, 0, 0, 0.025)');
      g.fillStyle = sheen;
      g.fillRect(0, 0, S, S);

      // Biến thiên độ nhám rất êm nhẹ để mặt sàn tự nhiên, không gương lóa
      const rVar = rg.createRadialGradient(S * 0.3, S * 0.4, 12, S * 0.5, S * 0.5, S * 0.72);
      rVar.addColorStop(0, 'rgba(128, 128, 128, 0.24)');
      rVar.addColorStop(1, 'rgba(176, 176, 176, 0.20)');
      rg.fillStyle = rVar;
      rg.fillRect(0, 0, S, S);
      paintMicroGrain(g, null, rg, 280, 0.012, 0.012, 0.9);

      // Khe giãn nở mảnh chuẩn nhà xưởng điện tử
      g.strokeStyle = 'rgba(15, 23, 42, 0.24)';
      g.lineWidth = 1.5;
      g.strokeRect(1, 1, S - 2, S - 2);

      // Lưới đồng tiếp địa ESD siêu mảnh tinh tế
      g.strokeStyle = 'rgba(226, 232, 240, 0.06)';
      g.setLineDash([6, 8]);
      g.lineWidth = 1.0;
      g.beginPath();
      g.moveTo(S * 0.5, 0); g.lineTo(S * 0.5, S);
      g.moveTo(0, S * 0.5); g.lineTo(S, S * 0.5);
      g.stroke();
      g.setLineDash([]);

      bg.strokeStyle = '#383838';
      bg.lineWidth = 2;
      bg.strokeRect(1, 1, S - 2, S - 2);

      rg.strokeStyle = '#ececec';
      rg.lineWidth = 3;
      rg.strokeRect(1, 1, S - 2, S - 2);

      matProps = { roughness: 0.60, metalness: 0.03, normalScale: 0.24, envMapIntensity: 0.42 };
    } else if (surface === 'checker_metal') {
      // Sàn Kim Loại Chống Trượt (Tôn nhám gân lá liễu 45° / 135° sáng ánh thép + gân nổi normalMap sắc nét)
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      bg.fillStyle = '#555555';
      bg.fillRect(0, 0, S, S);
      rg.fillStyle = '#888888';
      rg.fillRect(0, 0, S, S);

      const drawLug = (ctx2, cx, cy, angle, col) => {
        ctx2.save();
        ctx2.translate(cx, cy);
        ctx2.rotate(angle);
        ctx2.fillStyle = col;
        ctx2.beginPath();
        ctx2.ellipse(0, 0, 19, 5.5, 0, 0, Math.PI * 2);
        ctx2.fill();
        ctx2.restore();
      };

      const step = 64;
      for (let y = 32; y < S; y += step) {
        for (let x = 32; x < S; x += step) {
          const odd = (((x / step) | 0) + ((y / step) | 0)) % 2 === 0;
          const ang = odd ? Math.PI / 4 : -Math.PI / 4;
          drawLug(g, x - 6, y - 6, ang, lightCss);
          drawLug(g, x + 6, y + 6, ang, lightCss);
          drawLug(bg, x - 6, y - 6, ang, '#ffffff');
          drawLug(bg, x + 6, y + 6, ang, '#ffffff');
          drawLug(rg, x - 6, y - 6, ang, '#303030');
          drawLug(rg, x + 6, y + 6, ang, '#303030');
        }
      }
      g.strokeStyle = darkCss;
      g.lineWidth = 2.5;
      g.strokeRect(0, 0, S, S);

      matProps = { roughness: 0.48, metalness: 0.78, normalScale: 0.95, envMapIntensity: 0.95 };
    } else if (surface === 'wood') {
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#7c7c7c';
      rg.fillRect(0, 0, S, S);
      paintMicroGrain(g, bg, rg, 360, 0.04, 0.03, 1.8);
      g.fillStyle = darkCss;
      g.fillRect(0, 0, 4, S);
      g.fillRect(S * 0.5, 0, 3, S);
      g.fillRect(0, S * 0.5, S * 0.5, 2.5);
      g.fillRect(S * 0.5, S - 3, S * 0.5, 3);
      bg.strokeStyle = '#222222';
      bg.lineWidth = 4;
      bg.strokeRect(0, 0, S * 0.5, S * 0.5);
      bg.strokeRect(S * 0.5, S * 0.5, S * 0.5, S * 0.5);
      rg.strokeStyle = '#e0e0e0';
      rg.lineWidth = 5;
      rg.strokeRect(0, 0, S * 0.5, S * 0.5);
      rg.strokeRect(S * 0.5, S * 0.5, S * 0.5, S * 0.5);
      matProps = { roughness: 0.62, metalness: 0.04, normalScale: 0.50, envMapIntensity: 0.65 };
    } else {
      // Sàn bê tông xoa bóng công nghiệp chuẩn Studio
      g.fillStyle = fillCss;
      g.fillRect(0, 0, S, S);
      rg.fillStyle = '#a4a4a4';
      rg.fillRect(0, 0, S, S);
      paintMicroGrain(g, bg, rg, 800, 0.05, 0.04, 1.8);
      g.strokeStyle = 'rgba(10, 16, 26, 0.36)';
      g.lineWidth = 2.5;
      g.strokeRect(0, 0, S, S);
      bg.strokeStyle = '#262626';
      bg.lineWidth = 3;
      bg.strokeRect(0, 0, S, S);
      rg.strokeStyle = '#ececec';
      rg.lineWidth = 4;
      rg.strokeRect(0, 0, S, S);
      matProps = { roughness: 0.74, metalness: 0.05, normalScale: 0.52, envMapIntensity: 0.62 };
    }

    // Chuyển heightmap (bc) -> Tangent-Space NormalMap sắc nét bằng bộ lọc Sobel 3x3
    const nc = this._heightToNormalCanvas(bc, 2.2);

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
    if (surface === 'checker_metal') { periodX = 240; periodY = 240; }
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

    const cacheKey = `${surface}|${String(hexColor).toLowerCase()}|${repX.toFixed(4)}|${repY.toFixed(4)}|${isSelected ? 1 : 0}|${isExtrudedMmUV ? 1 : 0}`;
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

    // Tìm các cầu thang & thang máy chở hàng ở tầng thấp hơn có đỉnh/giếng thang vươn tới tầng này để khoét lỗ thông sàn
    const holes = [];
    if (levelElevationMm > 300 && Array.isArray(allParts) && allParts.length > 0) {
      let sortedLvs = null;
      for (let i = 0, n = allParts.length; i < n; i++) {
        const p = allParts[i];
        if (!p) continue;
        const sh = p.shape;
        if (
          sh !== 'stairs' &&
          sh !== 'stairs_l' &&
          sh !== 'elevator' &&
          !p.cutsUpperSlab &&
          p.assetId !== 'FAC_FREIGHT_ELEVATOR_01' &&
          !p.traits?.elevator &&
          !p.contract?.traits?.elevator
        ) {
          continue;
        }
        const isElev =
          sh === 'elevator' ||
          p.assetId === 'FAC_FREIGHT_ELEVATOR_01' ||
          Boolean(p.traits?.elevator || p.contract?.traits?.elevator) ||
          isElevatorPart(p);
        // Thang máy khoét đúng lòng giếng cabin (để 4 trụ khung thép tì chắc chắn lên mép sàn tầng trên)
        const hl = isElev ? Math.max(900, p.l * 0.415) : p.l * 0.5;
        const hw = isElev ? Math.max(1000, p.w * 0.445) : p.w * 0.5;
        const inX = p.x >= slab.x - hl && p.x <= slab.x + slab.w + hl;
        const inY = p.y >= slab.y - hw && p.y <= slab.y + slab.d + hw;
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
        } else {
          const stairTop = partBase + p.h;
          cutsThisLevel = partBase < levelElevationMm - 300 && Math.abs(stairTop - levelElevationMm) <= 700;
        }
        if (cutsThisLevel) {
          // Tính 4 góc lỗ thông sàn theo tọa độ mặt bằng (mm) rồi đổi sang local của slab
          const rad = degToRad(p.rotDeg || 0);
          const c = Math.cos(rad), s = Math.sin(rad);
          const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([lx, ly]) => ({
            x: (p.x + lx * c - ly * s - slab.x) * MM,
            y: -(p.y + lx * s + ly * c - slab.y) * MM
          }));
          holes.push(pts);
        }
      }
    }

    const group = new THREE.Group();
    group.userData.slabId = slab.id;

    const sw = slab.w * MM;
    const sd = slab.d * MM;

    if (holes.length > 0) {
      const shape = new THREE.Shape([
        new THREE.Vector2(0, 0),
        new THREE.Vector2(sw, 0),
        new THREE.Vector2(sw, -sd),
        new THREE.Vector2(0, -sd)
      ]);
      for (const hPts of holes) {
        // Clamp nhẹ vào trong biên tấm sàn để tránh lỗi cắt đa giác
        const clamped = hPts.map(pt => new THREE.Vector2(
          Math.max(0.05, Math.min(sw - 0.05, pt.x)),
          Math.min(-0.05, Math.max(-sd + 0.05, pt.y))
        ));
        shape.holes.push(new THREE.Path(clamped));
      }
      const geo = new THREE.ExtrudeGeometry(shape, { depth: thickM, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const mat = this.createSlabMaterial(slab, isSelected, true);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(slab.x * MM, yTopM - thickM, slab.y * MM);
      mesh.receiveShadow = true;
      mesh.userData.slabId = slab.id;
      group.add(mesh);
    } else {
      const topMat = this.createSlabMaterial(slab, isSelected, false);
      const sideMat = this._getSideMaterial(isSelected);
      const geo = new THREE.BoxGeometry(sw, thickM, sd);
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      mesh.position.set((slab.x + slab.w * 0.5) * MM, yTopM - thickM * 0.5, (slab.y + slab.d * 0.5) * MM);
      mesh.receiveShadow = true;
      mesh.userData.slabId = slab.id;
      group.add(mesh);
    }

    // Viền chân đế kiến trúc mảnh tinh tế bao quanh tấm sàn (không làm chìm vạch vàng 5S)
    const rimCol = isSelected ? 0x38bdf8 : 0x334155;
    const borderPts = [
      new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, slab.y * MM + 0.04),
      new THREE.Vector3((slab.x + slab.w) * MM - 0.04, yTopM + 0.004, slab.y * MM + 0.04),
      new THREE.Vector3((slab.x + slab.w) * MM - 0.04, yTopM + 0.004, (slab.y + slab.d) * MM - 0.04),
      new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, (slab.y + slab.d) * MM - 0.04),
      new THREE.Vector3(slab.x * MM + 0.04, yTopM + 0.004, slab.y * MM + 0.04)
    ];
    const lineGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    group.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: rimCol })));

    return group;
  }
}
