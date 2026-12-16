// ==========================================================================
// Unified Floating Window & Popup Manager (PopupManager)
// Quản lý đồng nhất toàn bộ cửa sổ nổi / popup / modal:
// 1. 100% kéo di chuyển được qua thanh tiêu đề + tự kẹp trong khung hình
// 2. Định vị thông minh cạnh con trỏ chuột (không đè lên tâm đối tượng 3D)
// 3. Tự động né va chạm (Zero Overlap) giữa #selToolbar, #accPanel & các bảng nổi
// 4. Chạm vùng trống / bên ngoài (click ngắn < 5px, không xung đột xoay 3D) để đóng
// ==========================================================================

export function rectOverlapArea(a, b) {
  const ox = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const oy = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return ox * oy;
}

/**
 * Thuật toán chọn tọa độ (left, top) gần con trỏ chuột nhất, luôn nằm gọn trong
 * vùng an toàn viewport và né tối đa các khung avoidRects (chống đè nhau tuyệt đối).
 */
export function computeNonOverlappingPos(
  anchorX,
  anchorY,
  w,
  h,
  viewport,
  avoidRects = [],
  opts = {}
) {
  const safeTop = opts.safeTop ?? 74;
  const safeLeft = opts.safeLeft ?? 70;
  const safeRight = opts.safeRight ?? 14;
  const safeBottom = opts.safeBottom ?? 16;
  const gap = opts.gap ?? 18;

  const vw = Math.max(320, viewport.width || 1280);
  const vh = Math.max(240, viewport.height || 800);
  const maxL = Math.max(safeLeft, vw - w - safeRight);
  const maxT = Math.max(safeTop, vh - h - safeBottom);
  const clamp = (l, t) => ({
    left: Math.max(safeLeft, Math.min(maxL, Math.round(l))),
    top: Math.max(safeTop, Math.min(maxT, Math.round(t)))
  });

  // Vùng bảo vệ nhẹ xung quanh con trỏ chuột để popup nằm bên cạnh thay vì đè lên điểm vừa click
  const cursorHalo = {
    left: anchorX - 18,
    top: anchorY - 18,
    width: 36,
    height: 36
  };

  const rawCandidates = [
    [anchorX + gap, anchorY - 22],             // Phải - ngang chuột (ưu tiên #1)
    [anchorX - w - gap, anchorY - 22],         // Trái - ngang chuột (ưu tiên #2)
    [anchorX + gap, anchorY - h + 22],         // Phải - trên chuột
    [anchorX - w - gap, anchorY - h + 22],     // Trái - trên chuột
    [anchorX - w * 0.5, anchorY + gap + 8],    // Ngay dưới chuột
    [anchorX - w * 0.5, anchorY - h - gap - 8] // Ngay trên chuột
  ];

  // Thêm vị trí né sang trái/phải/dưới trực tiếp các avoidRects nếu các vị trí cạnh chuột đều vướng
  for (const ar of avoidRects) {
    rawCandidates.push(
      [ar.left + ar.width + 12, ar.top],
      [ar.left - w - 12, ar.top],
      [ar.left, ar.top + ar.height + 12],
      [ar.left, ar.top - h - 12]
    );
  }

  let best = null;
  let bestScore = Infinity;

  for (let i = 0; i < rawCandidates.length; i++) {
    const pos = clamp(rawCandidates[i][0], rawCandidates[i][1]);
    const candRect = { left: pos.left, top: pos.top, width: w, height: h };

    let overlapPanels = 0;
    for (const ar of avoidRects) {
      overlapPanels += rectOverlapArea(candRect, ar);
    }
    const overlapCursor = rectOverlapArea(candRect, cursorHalo);
    const cx = pos.left + w * 0.5;
    const cy = pos.top + h * 0.5;
    const dist = Math.hypot(cx - anchorX, cy - anchorY);

    // Ưu tiên tuyệt đối KHÔNG đè popup khác -> không đè điểm click -> giữ nguyên thứ tự ưu tiên Phải/Trái cạnh chuột
    const clampedShift = Math.hypot(pos.left - rawCandidates[i][0], pos.top - rawCandidates[i][1]);
    const score = overlapPanels * 100 + overlapCursor * 25 + clampedShift * 4 + i * 95 + dist * 0.2;
    if (score < bestScore) {
      bestScore = score;
      best = pos;
    }
  }

  return best || clamp(anchorX + gap, anchorY - 22);
}

export class PopupManager {
  constructor() {
    this.windows = new Map(); // id -> entry
    this.zCounter = 46;
    this._outsideTrack = null;
    this._bindGlobalListeners();
  }

  _getSafeInsets() {
    return { safeTop: 74, safeLeft: 70, safeRight: 14, safeBottom: 16 };
  }

  _measure(el, fallbackW = 340, fallbackH = 260) {
    const r = el.getBoundingClientRect();
    return {
      width: Math.round(r.width || el.offsetWidth || fallbackW),
      height: Math.round(r.height || el.offsetHeight || fallbackH)
    };
  }

  _applyAbsPos(el, left, top, opts = {}) {
    const { safeTop, safeLeft, safeRight, safeBottom } = { ...this._getSafeInsets(), ...opts };
    const { width, height } = this._measure(el, opts.fallbackW, opts.fallbackH);
    const maxL = Math.max(safeLeft, window.innerWidth - width - safeRight);
    const maxT = Math.max(safeTop, window.innerHeight - height - safeBottom);
    const cl = Math.max(safeLeft, Math.min(maxL, Math.round(left)));
    const ct = Math.max(safeTop, Math.min(maxT, Math.round(top)));
    el.style.left = `${cl}px`;
    el.style.top = `${ct}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.transform = 'none';
    return { left: cl, top: ct, width, height };
  }

  /**
   * Đăng ký 1 cửa sổ popup vào hệ thống quản lý kéo-thả / z-index / kẹp viewport / chạm ngoài để đóng.
   */
  register(id, el, opts = {}) {
    if (!el) return null;
    const entry = {
      id,
      el,
      handleSelector: opts.handleSelector || '.acc-head, .lr-head, .fc-header, .sel-head-row, .gmodal-head, .tray-drag-handle',
      closeOnOutside: opts.closeOnOutside !== false,
      onClose: opts.onClose || (() => el.classList.add('hidden')),
      isOpen: opts.isOpen || (() => !el.classList.contains('hidden')),
      ignoreOutsideSelectors: opts.ignoreOutsideSelectors || [],
      safeTop: opts.safeTop,
      safeLeft: opts.safeLeft,
      storageKey: opts.storageKey || '',
      isModalBackdrop: Boolean(opts.isModalBackdrop),
      dragTargetEl: opts.dragTargetEl || el,
      customMoved: false
    };
    this.windows.set(id, entry);

    const dragBox = entry.dragTargetEl;
    dragBox.classList.add('pm-draggable');

    // Khôi phục vị trí nếu có lưu
    if (entry.storageKey) {
      try {
        const saved = JSON.parse(localStorage.getItem(entry.storageKey) || 'null');
        if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
          entry.customMoved = true;
          dragBox.dataset.pmSavedLeft = String(saved.left);
          dragBox.dataset.pmSavedTop = String(saved.top);
        }
      } catch (_) {}
    }

    // Bring to front khi chạm vào bất kỳ chỗ nào trên cửa sổ
    dragBox.addEventListener('pointerdown', () => {
      if (!entry.isModalBackdrop) this.bringToFront(id);
    }, true);

    // Kéo di chuyển bằng thanh tiêu đề (delegation nên vẫn chạy tốt sau khi re-render innerHTML!)
    let drag = null;
    dragBox.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, select, textarea, a, label, .fc-palette, .fc-viewport')) return;
      const handle = e.target.closest(entry.handleSelector);
      if (!handle || !dragBox.contains(handle)) return;
      const rect = dragBox.getBoundingClientRect();
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        moved: false
      };
      if (!entry.isModalBackdrop) this.bringToFront(id);
    });

    window.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        entry.customMoved = true;
        dragBox.classList.add('is-dragging', 'is-custom-pos');
      }
      if (!drag.moved) return;
      this._applyAbsPos(dragBox, drag.origLeft + dx, drag.origTop + dy, {
        safeTop: entry.safeTop ?? (entry.isModalBackdrop ? 16 : 74),
        safeLeft: entry.safeLeft ?? (entry.isModalBackdrop ? 16 : 70)
      });
    });

    window.addEventListener('pointerup', () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      dragBox.classList.remove('is-dragging');
      if (moved && entry.storageKey) {
        const l = parseFloat(dragBox.style.left);
        const t = parseFloat(dragBox.style.top);
        if (Number.isFinite(l) && Number.isFinite(t)) {
          try { localStorage.setItem(entry.storageKey, JSON.stringify({ left: l, top: t })); } catch (_) {}
        }
      }
    });

    // Nhấp đúp vào thanh tiêu đề để đưa cửa sổ về vị trí chuẩn
    dragBox.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, input, select, textarea, a, label')) return;
      const handle = e.target.closest(entry.handleSelector);
      if (!handle || !dragBox.contains(handle)) return;
      this.resetPosition(id);
    });

    return entry;
  }

  bringToFront(id) {
    const entry = this.windows.get(id);
    if (!entry) return;
    this.zCounter = Math.min(59, this.zCounter + 1);
    if (this.zCounter >= 59) {
      // Chuẩn hóa lại dải z-index để không bao giờ tràn đè lên Toast (62) hay Modal (70)
      let z = 44;
      const sorted = [...this.windows.values()]
        .filter(w => !w.isModalBackdrop && w.id !== id)
        .sort((a, b) => (parseInt(a.dragTargetEl.style.zIndex || '44', 10) - parseInt(b.dragTargetEl.style.zIndex || '44', 10)));
      for (const w of sorted) {
        w.dragTargetEl.style.zIndex = String(++z);
      }
      this.zCounter = ++z;
    }
    entry.dragTargetEl.style.zIndex = String(this.zCounter);
  }

  resetPosition(id) {
    const entry = this.windows.get(id);
    if (!entry) return;
    entry.customMoved = false;
    const box = entry.dragTargetEl;
    box.classList.remove('is-custom-pos');
    box.style.left = '';
    box.style.top = '';
    box.style.right = '';
    box.style.bottom = '';
    box.style.transform = '';
    delete box.dataset.pmSavedLeft;
    delete box.dataset.pmSavedTop;
    if (entry.storageKey) {
      try { localStorage.removeItem(entry.storageKey); } catch (_) {}
    }
    if (id === 'routing') this.placeCentered(box);
  }

  getVisibleRects(excludeIds = []) {
    const ex = new Set(excludeIds);
    const rects = [];
    for (const [id, entry] of this.windows.entries()) {
      if (ex.has(id) || entry.isModalBackdrop) continue;
      if (!entry.isOpen()) continue;
      const r = entry.dragTargetEl.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) {
        rects.push({ left: r.left, top: r.top, width: r.width, height: r.height });
      }
    }
    return rects;
  }

  /**
   * Căn giữa cửa sổ an toàn trong vùng làm việc (dưới Đảo kính mờ & bên phải thanh Rail).
   */
  placeCentered(el, opts = {}) {
    if (!el) return null;
    const safeTop = opts.safeTop ?? 76;
    const safeLeft = opts.safeLeft ?? 72;
    const safeRight = opts.safeRight ?? 16;
    const safeBottom = opts.safeBottom ?? 18;
    const { width, height } = this._measure(el, opts.fallbackW || 920, opts.fallbackH || 560);
    const availW = Math.max(300, window.innerWidth - safeLeft - safeRight);
    const availH = Math.max(240, window.innerHeight - safeTop - safeBottom);
    const left = safeLeft + Math.max(0, (availW - width) * 0.5);
    const top = safeTop + Math.max(0, (availH - height) * 0.5);
    return this._applyAbsPos(el, left, top, { safeTop, safeLeft, safeRight, safeBottom });
  }

  /**
   * Đặt popup gần con trỏ chuột (ưu tiên nằm bên cạnh, tự lật khi sát mép & né các popup đang mở).
   */
  placeNearCursor(el, clientX, clientY, opts = {}) {
    if (!el) return null;
    const excludeIds = opts.excludeIds || [];
    const avoidRects = [
      ...(opts.avoidRects || []),
      ...this.getVisibleRects(excludeIds)
    ];
    const { width, height } = this._measure(el, opts.fallbackW || 340, opts.fallbackH || 240);
    const pos = computeNonOverlappingPos(
      clientX,
      clientY,
      width,
      height,
      { width: window.innerWidth, height: window.innerHeight },
      avoidRects,
      {
        safeTop: opts.safeTop ?? 74,
        safeLeft: opts.safeLeft ?? 70,
        safeRight: opts.safeRight ?? 14,
        safeBottom: opts.safeBottom ?? 16,
        gap: opts.gap ?? 18
      }
    );
    return this._applyAbsPos(el, pos.left, pos.top, opts);
  }

  /**
   * Đặt popup ngay cạnh 1 popup khác (VD: mở #accPanel từ nút bên trong #selToolbar mà không bao giờ đè lên nhau,
   * kể cả trên màn hình hẹp 860px — tự dịch nhẹ popup anh em sang trái để xếp song song 0% đè nhau!).
   */
  placeBesidePanel(el, siblingEl, opts = {}) {
    if (!el) return null;
    if (!siblingEl || siblingEl.classList.contains('hidden')) {
      return this.placeCentered(el, opts);
    }
    const sr = siblingEl.getBoundingClientRect();
    const { width, height } = this._measure(el, opts.fallbackW || 360, opts.fallbackH || 380);
    const safeTop = opts.safeTop ?? 74;
    const safeLeft = opts.safeLeft ?? 70;
    const safeRight = opts.safeRight ?? 14;
    const gap = opts.gap ?? 12;

    const rightSpace = window.innerWidth - (sr.right + gap) - safeRight;
    const leftSpace = sr.left - gap - safeLeft;
    let left;
    let top = sr.top;

    if (rightSpace >= width) {
      left = sr.right + gap;
    } else if (leftSpace >= width) {
      left = sr.left - width - gap;
    } else if (safeLeft + sr.width + gap + width + safeRight <= window.innerWidth) {
      // Màn hình cỡ trung (VD: 860px): tự dịch nhẹ siblingEl về mép trái an toàn để 2 popup đứng song song 0px đè nhau!
      const newSibLeft = Math.max(safeLeft, window.innerWidth - safeRight - width - gap - sr.width);
      siblingEl.style.left = `${Math.round(newSibLeft)}px`;
      siblingEl.style.right = 'auto';
      siblingEl.style.transform = 'none';
      left = Math.round(newSibLeft + sr.width + gap);
    } else {
      // Màn hình siêu nhỏ không đủ chiều ngang cho cả 2 -> ưu tiên đặt gọn phía trên/dưới hoặc ẩn tạm sibling để KHÔNG đè nhau!
      const belowSpace = window.innerHeight - (sr.bottom + gap) - 16;
      const aboveSpace = sr.top - gap - safeTop;
      if (belowSpace >= height) {
        left = sr.left;
        top = sr.bottom + gap;
      } else if (aboveSpace >= height) {
        left = sr.left;
        top = sr.top - height - gap;
      } else {
        if (opts.hideSiblingIfTight) siblingEl.classList.add('hidden');
        return this.placeCentered(el, opts);
      }
    }

    return this._applyAbsPos(el, left, top, opts);
  }

  /**
   * Kẹp toàn bộ các cửa sổ đang mở vào khung nhìn (khi resize hoặc vừa mở).
   */
  clampAll() {
    for (const entry of this.windows.values()) {
      if (!entry.isOpen()) continue;
      const box = entry.dragTargetEl;
      if (box.style.left && box.style.top) {
        const l = parseFloat(box.style.left);
        const t = parseFloat(box.style.top);
        if (Number.isFinite(l) && Number.isFinite(t)) {
          this._applyAbsPos(box, l, t, {
            safeTop: entry.safeTop ?? (entry.isModalBackdrop ? 16 : 74),
            safeLeft: entry.safeLeft ?? (entry.isModalBackdrop ? 16 : 70)
          });
        }
      }
    }
  }

  /**
   * Đóng cửa sổ nổi trên cùng khi nhấn Escape. Trả về true nếu đã đóng ít nhất 1 cửa sổ.
   */
  closeTopmost() {
    const openEntries = [...this.windows.values()].filter(w => w.isOpen() && w.closeOnOutside);
    if (!openEntries.length) return false;
    openEntries.sort((a, b) => {
      const za = a.isModalBackdrop ? 100 : parseInt(a.dragTargetEl.style.zIndex || '44', 10);
      const zb = b.isModalBackdrop ? 100 : parseInt(b.dragTargetEl.style.zIndex || '44', 10);
      return zb - za;
    });
    openEntries[0].onClose();
    return true;
  }

  _bindGlobalListeners() {
    window.addEventListener('resize', () => this.clampAll());

    // Chạm ra vùng trống / ngoài popup để tự đóng (phân biệt rõ click ngắn < 5px vs kéo xoay 3D!)
    // Lưu trạng thái insideIds & ignoredIds ngay tại thời điểm pointerdown để tránh đóng nhầm
    // khi phần tử vừa bấm bị re-render (detach khỏi DOM) trước sự kiện pointerup!
    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) { this._outsideTrack = null; return; }
      const tgt = e.target;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const insideIds = new Set();
      const ignoredIds = new Set();
      const backdropHitIds = new Set();

      for (const entry of this.windows.values()) {
        if (!entry.closeOnOutside || !entry.isOpen()) continue;
        if (entry.isModalBackdrop) {
          const inEl = entry.el.contains(tgt) || path.includes(entry.el);
          const inBox = entry.dragTargetEl.contains(tgt) || path.includes(entry.dragTargetEl);
          if (tgt === entry.el || (inEl && !inBox)) {
            backdropHitIds.add(entry.id);
          }
          continue;
        }
        if (entry.el.contains(tgt) || path.includes(entry.el)) {
          insideIds.add(entry.id);
          continue;
        }
        if (tgt && typeof tgt.closest === 'function') {
          for (const sel of entry.ignoreOutsideSelectors) {
            if (tgt.closest(sel)) { ignoredIds.add(entry.id); break; }
          }
        }
      }
      this._outsideTrack = { x: e.clientX, y: e.clientY, target: tgt, insideIds, ignoredIds, backdropHitIds };
    }, true);

    window.addEventListener('pointerup', (e) => {
      const tr = this._outsideTrack;
      this._outsideTrack = null;
      if (!tr || e.button !== 0) return;
      if (Math.hypot(e.clientX - tr.x, e.clientY - tr.y) > 5) return; // Đang kéo xoay/pan 3D -> không đóng!

      const tgt = tr.target;
      if (!tgt || !tgt.closest) return;

      for (const entry of this.windows.values()) {
        if (!entry.closeOnOutside || !entry.isOpen()) continue;
        // Modal có nền mờ backdrop: bấm thẳng vào backdrop (ngoài .gmodal) -> đóng ngay
        if (entry.isModalBackdrop) {
          if (tr.backdropHitIds.has(entry.id)) {
            entry.onClose();
          }
          continue;
        }
        // Nếu bấm bên trong chính cửa sổ này (kể cả khi DOM vừa re-render sau pointerdown) -> bỏ qua
        if (tr.insideIds.has(entry.id) || entry.el.contains(tgt)) continue;
        // Bỏ qua các nút toggle mở chính cửa sổ đó
        if (tr.ignoredIds.has(entry.id)) continue;
        let ignored = false;
        for (const sel of entry.ignoreOutsideSelectors) {
          if (tgt.closest(sel)) { ignored = true; break; }
        }
        if (ignored) continue;
        // Bỏ qua khi bấm sang popup phụ khác (trừ khi bấm nền 3D hoặc vùng trống)
        entry.onClose();
      }
    });
  }
}
