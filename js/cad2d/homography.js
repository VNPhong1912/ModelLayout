// ==========================================================================
// Nắn phẳng Ảnh / Video Mặt sàn Xưởng theo 4 góc Khoang cột (Homography 3x3)
// Chạy được 100% Client-side trên Web Online + Tăng tốc bằng OpenCV server.py nếu có
// ==========================================================================

import { uid } from '../core/schema.js';

/**
 * Giải hệ phương trình tuyến tính 8 ẩn tìm ma trận Homography H (đích -> nguồn)
 * để biến tứ giác phối cảnh (P1, P2, P3, P4) thành hình chữ nhật mặt bằng chuẩn 1:1
 */
function solveHomographyRectToQuad(dstW, dstH, quad) {
  // Ánh xạ từ chữ nhật đích (u, v) in [0..dstW] x [0..dstH] sang tứ giác ảnh gốc (x, y)
  const rect = [
    { u: 0, v: 0 },
    { u: dstW, v: 0 },
    { u: dstW, v: dstH },
    { u: 0, v: dstH }
  ];

  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { u, v } = rect[i];
    const { x, y } = quad[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  // Khử Gauss có chọn phần tử trụ (Partial Pivoting)
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const div = A[col][col] || 1e-12;
    for (let j = col; j < n; j++) A[col][j] /= div;
    b[col] /= div;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

/**
 * Biến đổi phối cảnh ngay trên trình duyệt (Client-side Homography Warp)
 */
export function warpPerspectiveClientSide(sourceCanvas, quadPts, outW = 640, outH = 640) {
  const H = solveHomographyRectToQuad(outW, outH, quadPts);
  const srcCtx = sourceCanvas.getContext('2d');
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(outW, outH);
  const dst = outImg.data;

  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const denom = H[6] * u + H[7] * v + 1;
      const sx = (H[0] * u + H[1] * v + H[2]) / denom;
      const sy = (H[3] * u + H[4] * v + H[5]) / denom;

      const dstIdx = (v * outW + u) * 4;
      if (sx >= 0 && sx < sw - 1 && sy >= 0 && sy < sh - 1) {
        // Nội suy song tuyến (Bilinear Interpolation) cho ảnh sàn mịn nét
        const x0 = sx | 0;
        const y0 = sy | 0;
        const fx = sx - x0;
        const fy = sy - y0;

        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        dst[dstIdx]     = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
        dst[dstIdx + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
        dst[dstIdx + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
        dst[dstIdx + 3] = 255;
      } else {
        dst[dstIdx + 3] = 0;
      }
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas.toDataURL('image/jpeg', 0.86);
}

export class FloorDewarpController {
  constructor(store, onToast) {
    this.store = store;
    this.onToast = onToast;
    this.canvas = document.getElementById('dewarpCanvas');
    this.ctx = this.canvas.getContext('2d');

    this.srcCanvas = document.createElement('canvas');
    this.videoEl = document.createElement('video');
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;

    // 4 điểm góc tỷ lệ chuẩn hóa (0..1) trên ảnh gốc
    this.quadNorm = [
      { x: 0.22, y: 0.35 },
      { x: 0.78, y: 0.35 },
      { x: 0.92, y: 0.88 },
      { x: 0.08, y: 0.88 }
    ];
    this.dragCornerIdx = -1;
    this.hasSource = false;

    this._createDefaultDemoImage();
    this._bindUI();
  }

  _createDefaultDemoImage() {
    // Tạo sẵn một khung hình hành lang nhà xưởng mẫu để người dùng có thể bấm thử ngay
    const c = this.srcCanvas;
    c.width = 800;
    c.height = 450;
    const g = c.getContext('2d');
    g.fillStyle = '#1e293b';
    g.fillRect(0, 0, 800, 170);
    g.fillStyle = '#334155';
    g.fillRect(0, 170, 800, 280);

    // Lưới gạch sàn phối cảnh & Vạch an toàn vàng
    g.strokeStyle = '#475569';
    g.lineWidth = 1.5;
    for (let i = -5; i <= 5; i++) {
      g.beginPath();
      g.moveTo(400 + i * 22, 170);
      g.lineTo(400 + i * 145, 450);
      g.stroke();
    }
    for (let y = 195; y < 450; y += 38) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(800, y); g.stroke();
    }
    g.strokeStyle = '#facc15';
    g.lineWidth = 5;
    g.beginPath(); g.moveTo(310, 175); g.lineTo(95, 450); g.stroke();
    g.beginPath(); g.moveTo(490, 175); g.lineTo(705, 450); g.stroke();

    // Vết chân máy trên sàn để thấy hiệu quả sau khi nắn phẳng
    g.fillStyle = '#0ea5e9';
    g.beginPath();
    g.moveTo(345, 225); g.lineTo(455, 225); g.lineTo(525, 360); g.lineTo(275, 360);
    g.closePath();
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = 'bold 17px Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.fillText('ẢNH MẪU KHOANG SÀN XƯỞNG (Hoặc tải ảnh/video mặt bằng)', 400, 42);
    g.font = '14px Consolas, monospace';
    g.fillText('VỊ TRÍ MÁY TRÊN SÀN', 400, 300);

    this.quadNorm = [
      { x: 310 / 800, y: 185 / 450 },
      { x: 490 / 800, y: 185 / 450 },
      { x: 685 / 800, y: 432 / 450 },
      { x: 115 / 800, y: 432 / 450 }
    ];
    this.hasSource = true;
  }

  open() {
    document.getElementById('modalFloorDewarp').classList.remove('hidden');
    setTimeout(() => this.redraw(), 30);
  }

  redraw() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.canvas.width = rect.width;
    this.canvas.height = rect.height;

    const W = rect.width;
    const H = rect.height;
    const ctx = this.ctx;
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, W, H);

    if (!this.hasSource) return;

    // Canh giữa ảnh nguồn giữ nguyên tỷ lệ khung hình
    const scale = Math.min(W / this.srcCanvas.width, H / this.srcCanvas.height);
    const dw = this.srcCanvas.width * scale;
    const dh = this.srcCanvas.height * scale;
    const ox = (W - dw) * 0.5;
    const oy = (H - dh) * 0.5;
    this._imgRect = { ox, oy, dw, dh };

    ctx.drawImage(this.srcCanvas, ox, oy, dw, dh);

    // Vẽ tứ giác xanh 4 điểm chuẩn sàn P1 -> P2 -> P3 -> P4
    const pts = this.quadNorm.map(q => ({ x: ox + q.x * dw, y: oy + q.y * dh }));
    ctx.fillStyle = 'rgba(16, 185, 129, 0.20)';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const labels = ['P1 (Trái-Trên)', 'P2 (Phải-Trên)', 'P3 (Phải-Dưới)', 'P4 (Trái-Dưới)'];
    pts.forEach((pt, idx) => {
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillText(labels[idx], pt.x + 9, pt.y - 6);
    });
  }

  _bindUI() {
    const fileInp = document.getElementById('inpFloorMedia');
    const scrubWrap = document.getElementById('videoScrubWrap');
    const timeSlider = document.getElementById('videoTimeSlider');

    fileInp.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (this._mediaUrl) {
        this.videoEl.onloadedmetadata = this.videoEl.onseeked = this.videoEl.onerror = null;
        this.videoEl.removeAttribute('src');
        this.videoEl.load();
        URL.revokeObjectURL(this._mediaUrl);
      }
      const url = this._mediaUrl = URL.createObjectURL(file);
      const release = () => {
        if (this._mediaUrl !== url) return;
        URL.revokeObjectURL(url);
        this._mediaUrl = null;
      };

      if (file.type.startsWith('video/')) {
        scrubWrap.style.display = 'flex';
        this.videoEl.onerror = release;
        this.videoEl.src = url;
        this.videoEl.onloadedmetadata = () => {
          timeSlider.max = String(this.videoEl.duration || 10);
          timeSlider.value = '0';
          this.videoEl.currentTime = 0;
        };
        this.videoEl.onseeked = () => {
          this.srcCanvas.width = this.videoEl.videoWidth || 1280;
          this.srcCanvas.height = this.videoEl.videoHeight || 720;
          this.srcCanvas.getContext('2d').drawImage(this.videoEl, 0, 0);
          this.hasSource = true;
          this.redraw();
        };
      } else {
        scrubWrap.style.display = 'none';
        const img = new Image();
        img.onerror = release;
        img.onload = () => {
          if (this._mediaUrl !== url) return;
          release();
          const maxSide = 1400;
          const s = Math.min(1, maxSide / Math.max(img.width, img.height));
          this.srcCanvas.width = Math.round(img.width * s);
          this.srcCanvas.height = Math.round(img.height * s);
          this.srcCanvas.getContext('2d').drawImage(img, 0, 0, this.srcCanvas.width, this.srcCanvas.height);
          this.hasSource = true;
          this.redraw();
        };
        img.src = url;
      }
    });

    timeSlider.addEventListener('input', () => {
      if (this.videoEl.readyState >= 1) {
        this.videoEl.currentTime = parseFloat(timeSlider.value);
      }
    });

    document.getElementById('btnGrabVideoFrame').addEventListener('click', () => {
      if (this.videoEl.videoWidth) {
        this.srcCanvas.width = this.videoEl.videoWidth;
        this.srcCanvas.height = this.videoEl.videoHeight;
        this.srcCanvas.getContext('2d').drawImage(this.videoEl, 0, 0);
        this.redraw();
        this.onToast?.('Đã chụp khung hình từ Video! Hãy kéo 4 góc P1..P4 vào khoang sàn.');
      }
    });

    // Kéo 4 điểm góc P1..P4 trên canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this._imgRect) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { ox, oy, dw, dh } = this._imgRect;

      let best = -1;
      let bestD = 24;
      this.quadNorm.forEach((q, idx) => {
        const px = ox + q.x * dw;
        const py = oy + q.y * dh;
        const d = Math.hypot(px - mx, py - my);
        if (d < bestD) { bestD = d; best = idx; }
      });
      if (best >= 0) {
        this.dragCornerIdx = best;
        this.canvas.setPointerCapture(e.pointerId);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.dragCornerIdx < 0 || !this._imgRect) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const { ox, oy, dw, dh } = this._imgRect;
      this.quadNorm[this.dragCornerIdx] = {
        x: Math.max(0, Math.min(1, (mx - ox) / dw)),
        y: Math.max(0, Math.min(1, (my - oy) / dh))
      };
      this.redraw();
    });

    this.canvas.addEventListener('pointerup', () => {
      this.dragCornerIdx = -1;
    });

    document.getElementById('btnClearFloorTiles').addEventListener('click', () => {
      this.store.snapshot();
      this.store.factory.floorTiles = [];
      this.store.emit('geometry');
      this.onToast?.('Đã xóa các tấm ảnh mặt sàn.');
    });

    document.getElementById('btnCommitDewarp').addEventListener('click', async () => {
      const tx = parseFloat(document.getElementById('dwTargetX').value) || 0;
      const ty = parseFloat(document.getElementById('dwTargetY').value) || 0;
      const tw = Math.max(500, parseFloat(document.getElementById('dwTargetW').value) || 6000);
      const th = Math.max(500, parseFloat(document.getElementById('dwTargetH').value) || 8000);

      const srcPts = this.quadNorm.map(q => ({
        x: q.x * this.srcCanvas.width,
        y: q.y * this.srcCanvas.height
      }));

      let warpedDataUrl = null;

      // Thử gọi API Python OpenCV (server.py) nếu đang chạy local để đạt độ nét cao nhất,
      // nếu chạy tĩnh Online trên mạng thì tự động dùng bộ giải Homography ngay trên trình duyệt!
      try {
        const resp = await fetch('/api/dewarp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageDataUrl: this.srcCanvas.toDataURL('image/jpeg', 0.9),
            points: srcPts,
            outW: 720,
            outH: Math.round(720 * (th / tw))
          })
        });
        if (resp.ok) {
          const res = await resp.json();
          warpedDataUrl = res.dataUrl;
        }
      } catch (_) {
        // Fallback sang Client-side JS Homography
      }

      if (!warpedDataUrl) {
        const outW = 540;
        const outH = Math.min(900, Math.max(240, Math.round(540 * (th / tw))));
        warpedDataUrl = warpPerspectiveClientSide(this.srcCanvas, srcPts, outW, outH);
      }

      this.store.snapshot();
      this.store.factory.floorTiles = this.store.factory.floorTiles || [];
      this.store.factory.floorTiles.push({
        id: uid('tile'),
        name: `Khoang sàn (${tx / 1000}m, ${ty / 1000}m)`,
        x: tx,
        y: ty,
        w: tw,
        h: th,
        opacity: 0.75,
        dataUrl: warpedDataUrl
      });
      // Tự động nhích X sang khoang cột kế tiếp (tiện ghép liên hoàn dọc chuyền 100m!)
      document.getElementById('dwTargetX').value = String(tx + tw);

      this.store.emit('geometry');
      document.getElementById('modalFloorDewarp').classList.add('hidden');
      this.onToast?.(`Đã nắn phẳng ảnh sàn vào khoang (${tx}..${tx + tw} mm)!`);
    });
  }
}
