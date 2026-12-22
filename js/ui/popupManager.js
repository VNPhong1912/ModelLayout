// ==========================================================================
// Unified Floating Window & Popup Manager (PopupManager)
// Quản lý đồng nhất toàn bộ cửa sổ nổi / popup / modal:
// 1. 100% kéo di chuyển được qua thanh tiêu đề + tự kẹp trong khung hình
// 2. Định vị thông minh cạnh con trỏ chuột (không đè lên tâm đối tượng 3D)
// 3. Tự động né va chạm (Zero Overlap) giữa #selToolbar, #accPanel & các bảng nổi
// 4. Chạm vùng trống / bên ngoài (click ngắn < 5px, không xung đột xoay 3D) để đóng
// ==========================================================================

const _animVisibilityTimers = new WeakMap();

function _clearAnimatedVisibilityPending(el) {
  const pending = _animVisibilityTimers.get(el);
  if (!pending) return;
  if (pending.timerId !== null && pending.timerId !== undefined) {
    clearTimeout(pending.timerId);
  }
  if (pending.rafId !== null && pending.rafId !== undefined) {
    if (typeof pending.cancelRaf === 'function') {
      try { pending.cancelRaf(pending.rafId); } catch (_) {}
    } else if (typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(pending.rafId); } catch (_) {}
    } else {
      clearTimeout(pending.rafId);
    }
  }
  _animVisibilityTimers.delete(el);
}

function _shouldUseImmediateVisibility(opts) {
  if (opts && opts.immediate === true) return true;
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      if (window.matchMedia('(prefers-reduced-motion: reduce)')?.matches) return true;
    }
  } catch (_) {}
  try {
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.graphics === 'eco') {
      return true;
    }
  } catch (_) {}
  return false;
}

/**
 * Toggle popup/panel visibility smoothly via `data-anim="entering|open|closing|hidden"` + `.hidden`,
 * guarded by a WeakMap timer registry so rapid close -> re-open never leaves elements stuck hidden.
 */
export function setAnimatedVisibility(el, open, opts = {}) {
  if (!el || typeof el !== 'object' || !el.classList) return;
  const shouldOpen = Boolean(open);
  const immediate = _shouldUseImmediateVisibility(opts);
  const rawDur = Number(opts?.durationMs);
  const durationMs = Number.isFinite(rawDur) && rawDur >= 0 ? rawDur : 180;

  if (shouldOpen) {
    const wasHidden = el.classList.contains('hidden');
    const prevAnim = el.dataset ? el.dataset.anim : '';
    _clearAnimatedVisibilityPending(el);
    el.classList.remove('hidden');

    if (immediate || (!wasHidden && prevAnim === 'open')) {
      if (el.dataset) el.dataset.anim = 'open';
      return;
    }

    if (el.dataset) el.dataset.anim = 'entering';
    try { void el.offsetWidth; } catch (_) {}

    const rafFn =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? window.requestAnimationFrame.bind(window)
          : null;
    const cancelRafFn =
      typeof cancelAnimationFrame === 'function'
        ? cancelAnimationFrame
        : typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
          ? window.cancelAnimationFrame.bind(window)
          : null;

    if (rafFn) {
      const rafId = rafFn(() => {
        _animVisibilityTimers.delete(el);
        if (!el.classList.contains('hidden') && el.dataset) {
          el.dataset.anim = 'open';
        }
      });
      _animVisibilityTimers.set(el, { timerId: null, rafId, cancelRaf: cancelRafFn });
    } else {
      const timerId = setTimeout(() => {
        _animVisibilityTimers.delete(el);
        if (!el.classList.contains('hidden') && el.dataset) {
          el.dataset.anim = 'open';
        }
      }, 16);
      _animVisibilityTimers.set(el, { timerId, rafId: null, cancelRaf: null });
    }
    return;
  }

  _clearAnimatedVisibilityPending(el);
  if (el.classList.contains('hidden')) return;

  if (immediate) {
    if (el.dataset) el.dataset.anim = 'hidden';
    el.classList.add('hidden');
    return;
  }

  if (el.dataset) el.dataset.anim = 'closing';
  const timerId = setTimeout(() => {
    _animVisibilityTimers.delete(el);
    if (el.dataset) el.dataset.anim = 'hidden';
    el.classList.add('hidden');
  }, durationMs);
  _animVisibilityTimers.set(el, { timerId, rafId: null, cancelRaf: null });
}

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

const CUSTOM_POS_PRESERVE_IDS = new Set([
  'underlay',
  'underlayPanel',
  'routing',
  'lineRes',
  'sel'
]);

const CUSTOM_POS_PRESERVE_DOM_IDS = new Set([
  'underlayPanel',
  'routingBoard',
  'lineResourceBoard',
  'lineResBoard',
  'selToolbar'
]);

export class PopupManager {
  constructor() {
    this.windows = new Map(); // id -> entry
    this.zCounter = 46;
    this._outsideTrack = null;
    this._activePrompt = null;
    this._bindGlobalListeners();
  }

  _getViewportSize() {
    const w = (typeof window !== 'undefined' && Number(window.innerWidth) > 0) ? window.innerWidth : 1280;
    const h = (typeof window !== 'undefined' && Number(window.innerHeight) > 0) ? window.innerHeight : 800;
    return { width: w, height: h };
  }

  _getSafeInsets() {
    return { safeTop: 74, safeLeft: 70, safeRight: 14, safeBottom: 16 };
  }

  _getDragSafeInsets(entry = null) {
    const isModal = Boolean(entry?.isModalBackdrop);
    return {
      safeTop: Number.isFinite(entry?.safeTop) ? entry.safeTop : (isModal ? 16 : 64),
      safeLeft: Number.isFinite(entry?.safeLeft) ? entry.safeLeft : 12,
      safeRight: Number.isFinite(entry?.safeRight) ? entry.safeRight : 12,
      safeBottom: Number.isFinite(entry?.safeBottom) ? entry.safeBottom : 12
    };
  }

  _findEntryByEl(el) {
    if (!el) return null;
    for (const entry of this.windows.values()) {
      if (entry.el === el || entry.dragTargetEl === el) return entry;
    }
    return null;
  }

  _shouldPreserveCustomPos(el, opts = {}) {
    if (opts.force === true || opts.preserveCustomPos === false) return false;
    const entry = this._findEntryByEl(el);
    if (!entry || !entry.customMoved) return false;
    if (opts.preserveCustomPos === true || entry.preserveCustomPos === true) return true;
    if (CUSTOM_POS_PRESERVE_IDS.has(entry.id)) return true;
    const domId = entry.el?.id || entry.dragTargetEl?.id || '';
    return CUSTOM_POS_PRESERVE_DOM_IDS.has(domId);
  }

  _clampEntryInPlace(entry, opts = {}) {
    if (!entry) return null;
    const box = entry.dragTargetEl || entry.el;
    if (!box) return null;
    const insets = this._getDragSafeInsets(entry);
    let l = parseFloat(box.style.left);
    let t = parseFloat(box.style.top);
    if (!Number.isFinite(l) || !Number.isFinite(t)) {
      const sl = parseFloat(box.dataset?.pmSavedLeft);
      const st = parseFloat(box.dataset?.pmSavedTop);
      if (Number.isFinite(sl) && Number.isFinite(st)) {
        l = sl;
        t = st;
      } else if (typeof box.getBoundingClientRect === 'function') {
        const r = box.getBoundingClientRect();
        if (r && (r.width > 0 || r.height > 0)) {
          l = r.left;
          t = r.top;
        }
      }
    }
    if (!Number.isFinite(l) || !Number.isFinite(t)) return null;
    box.classList?.add('is-custom-pos');
    return this._applyAbsPos(box, l, t, {
      ...insets,
      fallbackW: opts.fallbackW,
      fallbackH: opts.fallbackH
    });
  }

  _measure(el, fallbackW = 340, fallbackH = 260) {
    const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { width: 0, height: 0 };
    return {
      width: Math.round(r.width || el.offsetWidth || fallbackW),
      height: Math.round(r.height || el.offsetHeight || fallbackH)
    };
  }

  _applyAbsPos(el, left, top, opts = {}) {
    const defaults = this._getSafeInsets();
    const safeTop = Number.isFinite(opts.safeTop) ? opts.safeTop : defaults.safeTop;
    const safeLeft = Number.isFinite(opts.safeLeft) ? opts.safeLeft : defaults.safeLeft;
    const safeRight = Number.isFinite(opts.safeRight) ? opts.safeRight : defaults.safeRight;
    const safeBottom = Number.isFinite(opts.safeBottom) ? opts.safeBottom : defaults.safeBottom;
    const hasCachedSize =
      Number.isFinite(opts.cachedW) &&
      opts.cachedW > 0 &&
      Number.isFinite(opts.cachedH) &&
      opts.cachedH > 0;
    const { width, height } = hasCachedSize
      ? { width: Math.round(opts.cachedW), height: Math.round(opts.cachedH) }
      : this._measure(el, opts.fallbackW, opts.fallbackH);
    const vp = this._getViewportSize();
    const maxL = Math.max(safeLeft, vp.width - width - safeRight);
    const maxT = Math.max(safeTop, vp.height - height - safeBottom);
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
      handleSelector: opts.handleSelector || '.acc-head, .lr-head, .fc-header, .sel-head-row, .gmodal-head, .tray-drag-handle, .ul-head, .arch-edit-head',
      closeOnOutside: opts.closeOnOutside !== false,
      onClose: opts.onClose || (() => el.classList.add('hidden')),
      onReset: typeof opts.onReset === 'function' ? opts.onReset : null,
      isOpen: opts.isOpen || (() => !el.classList.contains('hidden')),
      ignoreOutsideSelectors: opts.ignoreOutsideSelectors || [],
      safeTop: opts.safeTop,
      safeLeft: opts.safeLeft,
      safeRight: opts.safeRight,
      safeBottom: opts.safeBottom,
      preserveCustomPos: opts.preserveCustomPos === true,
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
    const safeDragInsets = () => this._getDragSafeInsets(entry);

    const endWindowDrag = (e) => {
      if (!drag) return;
      if (
        e &&
        e.pointerId !== undefined &&
        drag.pointerId !== undefined &&
        e.pointerId !== drag.pointerId
      ) {
        return;
      }
      const cur = drag;
      drag = null;
      dragBox.classList.remove('is-dragging');
      if (cur.captured && e?.type !== 'lostpointercapture' && cur.pointerId !== undefined) {
        try { dragBox.releasePointerCapture?.(cur.pointerId); } catch (_) {}
      }
      if (cur.moved) {
        const l = parseFloat(dragBox.style.left);
        const t = parseFloat(dragBox.style.top);
        if (Number.isFinite(l) && Number.isFinite(t)) {
          // Re-measure once at drag end to clamp accurately without per-move layout thrashing
          const finalPos = this._applyAbsPos(dragBox, l, t, safeDragInsets());
          if (entry.storageKey) {
            try {
              localStorage.setItem(entry.storageKey, JSON.stringify({ left: finalPos.left, top: finalPos.top }));
            } catch (_) {}
          }
        }
      }
    };

    dragBox.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, select, textarea, a, label, .fc-palette, .fc-viewport')) return;
      const handle = e.target.closest(entry.handleSelector);
      if (!handle || !dragBox.contains(handle)) return;
      const rect = typeof dragBox.getBoundingClientRect === 'function'
        ? dragBox.getBoundingClientRect()
        : { left: 0, top: 0, width: 0, height: 0 };
      const cachedW = Math.round(rect.width || dragBox.offsetWidth || 340);
      const cachedH = Math.round(rect.height || dragBox.offsetHeight || 260);
      drag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
        cachedW,
        cachedH,
        moved: false,
        captured: false
      };
      if (!entry.isModalBackdrop) this.bringToFront(id);
    });

    const onWindowPointerMove = (e) => {
      if (!drag) return;
      if (
        e.pointerId !== undefined &&
        drag.pointerId !== undefined &&
        e.pointerId !== drag.pointerId
      ) {
        return;
      }
      if (e.buttons === 0) {
        endWindowDrag(e);
        return;
      }
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        entry.customMoved = true;
        dragBox.classList.add('is-dragging', 'is-custom-pos');
        try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) {}
        if (!drag.captured && drag.pointerId !== undefined && typeof dragBox.setPointerCapture === 'function') {
          drag.captured = true;
          try { dragBox.setPointerCapture(drag.pointerId); } catch (_) {}
        }
      }
      if (!drag.moved) return;
      this._applyAbsPos(dragBox, drag.origLeft + dx, drag.origTop + dy, {
        ...safeDragInsets(),
        cachedW: drag.cachedW,
        cachedH: drag.cachedH
      });
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', endWindowDrag);
      window.addEventListener('pointercancel', endWindowDrag);
    }
    dragBox.addEventListener('lostpointercapture', endWindowDrag);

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
    if (entry.customMoved && entry.isOpen()) {
      const box = entry.dragTargetEl;
      if ((box.style.left && box.style.top) || (box.dataset?.pmSavedLeft && box.dataset?.pmSavedTop)) {
        this._clampEntryInPlace(entry);
      }
    }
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
    if (typeof entry.onReset === 'function') {
      entry.onReset(entry);
      return;
    }
    if (id === 'routing') {
      this.placeCentered(box, { force: true, safeTop: 76, safeLeft: 72, fallbackW: 980, fallbackH: 580 });
    } else if (id === 'lineRes' && entry.isOpen()) {
      this.placeCentered(box, { force: true, safeTop: 72, safeLeft: 64, safeRight: 64, fallbackW: 840, fallbackH: 650 });
    } else if ((id === 'sel' || id === 'archEdit' || (id === 'acc' && box.classList.contains('ctx-pos'))) && entry.isOpen()) {
      this.placeCentered(box, { force: true, fallbackW: 360, fallbackH: 220 });
    }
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
    const targetEl = typeof el === 'string' ? this.windows.get(el)?.dragTargetEl : el;
    if (!targetEl) return null;
    if (this._shouldPreserveCustomPos(targetEl, opts)) {
      const entry = this._findEntryByEl(targetEl);
      const clamped = this._clampEntryInPlace(entry, opts);
      if (clamped) return clamped;
    }
    const safeTop = opts.safeTop ?? 76;
    const safeLeft = opts.safeLeft ?? 72;
    const safeRight = opts.safeRight ?? 16;
    const safeBottom = opts.safeBottom ?? 18;
    const { width, height } = this._measure(targetEl, opts.fallbackW || 920, opts.fallbackH || 560);
    const vp = this._getViewportSize();
    const availW = Math.max(300, vp.width - safeLeft - safeRight);
    const availH = Math.max(240, vp.height - safeTop - safeBottom);
    const left = safeLeft + Math.max(0, (availW - width) * 0.5);
    const top = safeTop + Math.max(0, (availH - height) * 0.5);
    return this._applyAbsPos(targetEl, left, top, {
      safeTop,
      safeLeft,
      safeRight,
      safeBottom,
      fallbackW: opts.fallbackW,
      fallbackH: opts.fallbackH
    });
  }

  /**
   * Đặt popup gần con trỏ chuột (ưu tiên nằm bên cạnh, tự lật khi sát mép & né các popup đang mở).
   * Tôn trọng vị trí người dùng tự kéo (entry.customMoved) khi preserveCustomPos=true hoặc trên các bảng nổi chính.
   */
  placeNearCursor(el, clientX, clientY, opts = {}) {
    const targetEl = typeof el === 'string' ? this.windows.get(el)?.dragTargetEl : el;
    if (!targetEl) return null;
    if (this._shouldPreserveCustomPos(targetEl, opts)) {
      const entry = this._findEntryByEl(targetEl);
      const clamped = this._clampEntryInPlace(entry, opts);
      if (clamped) return clamped;
    }
    const excludeIds = opts.excludeIds || [];
    const avoidRects = [
      ...(opts.avoidRects || []),
      ...this.getVisibleRects(excludeIds)
    ];
    const { width, height } = this._measure(targetEl, opts.fallbackW || 340, opts.fallbackH || 240);
    const vp = this._getViewportSize();
    const pos = computeNonOverlappingPos(
      clientX,
      clientY,
      width,
      height,
      vp,
      avoidRects,
      {
        safeTop: opts.safeTop ?? 74,
        safeLeft: opts.safeLeft ?? 70,
        safeRight: opts.safeRight ?? 14,
        safeBottom: opts.safeBottom ?? 16,
        gap: opts.gap ?? 18
      }
    );
    return this._applyAbsPos(targetEl, pos.left, pos.top, opts);
  }

  positionNear(el, clientX, clientY, opts = {}) {
    return this.placeNearCursor(el, clientX, clientY, opts);
  }

  showNear(elOrId, clientX, clientY, opts = {}) {
    const entry = typeof elOrId === 'string' ? this.windows.get(elOrId) : this._findEntryByEl(elOrId);
    const targetEl = entry ? entry.dragTargetEl : elOrId;
    if (!targetEl) return null;
    targetEl.classList?.remove('hidden');
    const pos = this.placeNearCursor(targetEl, clientX, clientY, opts);
    if (entry && !entry.isModalBackdrop) this.bringToFront(entry.id);
    return pos;
  }

  /**
   * Đặt popup ngay cạnh 1 popup khác (VD: mở #accPanel từ nút bên trong #selToolbar mà không bao giờ đè lên nhau,
   * kể cả trên màn hình hẹp 860px — tự dịch nhẹ popup cùng cặp sang trái để xếp song song 0% đè nhau!).
   */
  placeBesidePanel(el, siblingEl, opts = {}) {
    const targetEl = typeof el === 'string' ? this.windows.get(el)?.dragTargetEl : el;
    if (!targetEl) return null;
    if (this._shouldPreserveCustomPos(targetEl, opts)) {
      const entry = this._findEntryByEl(targetEl);
      const clamped = this._clampEntryInPlace(entry, opts);
      if (clamped) return clamped;
    }
    if (!siblingEl || siblingEl.classList.contains('hidden')) {
      return this.placeCentered(targetEl, opts);
    }
    const sr = siblingEl.getBoundingClientRect();
    const { width, height } = this._measure(targetEl, opts.fallbackW || 360, opts.fallbackH || 380);
    const vp = this._getViewportSize();
    const safeTop = opts.safeTop ?? 74;
    const safeLeft = opts.safeLeft ?? 70;
    const safeRight = opts.safeRight ?? 14;
    const gap = opts.gap ?? 12;

    const rightSpace = vp.width - (sr.right + gap) - safeRight;
    const leftSpace = sr.left - gap - safeLeft;
    let left;
    let top = sr.top;

    if (rightSpace >= width) {
      left = sr.right + gap;
    } else if (leftSpace >= width) {
      left = sr.left - width - gap;
    } else if (safeLeft + sr.width + gap + width + safeRight <= vp.width) {
      // Màn hình cỡ trung (VD: 860px): tự dịch nhẹ siblingEl về mép trái an toàn để 2 popup đứng song song 0px đè nhau!
      const newSibLeft = Math.max(safeLeft, vp.width - safeRight - width - gap - sr.width);
      siblingEl.style.left = `${Math.round(newSibLeft)}px`;
      siblingEl.style.right = 'auto';
      siblingEl.style.transform = 'none';
      left = Math.round(newSibLeft + sr.width + gap);
    } else {
      // Màn hình siêu nhỏ không đủ chiều ngang cho cả 2 -> ưu tiên đặt gọn phía trên/dưới hoặc ẩn tạm sibling để KHÔNG đè nhau!
      const belowSpace = vp.height - (sr.bottom + gap) - 16;
      const aboveSpace = sr.top - gap - safeTop;
      if (belowSpace >= height) {
        left = sr.left;
        top = sr.bottom + gap;
      } else if (aboveSpace >= height) {
        left = sr.left;
        top = sr.top - height - gap;
      } else {
        if (opts.hideSiblingIfTight) siblingEl.classList.add('hidden');
        return this.placeCentered(targetEl, opts);
      }
    }

    return this._applyAbsPos(targetEl, left, top, opts);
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
          const insets = entry.customMoved
            ? this._getDragSafeInsets(entry)
            : {
                safeTop: Number.isFinite(entry.safeTop) ? entry.safeTop : (entry.isModalBackdrop ? 16 : 74),
                safeLeft: Number.isFinite(entry.safeLeft) ? entry.safeLeft : (entry.isModalBackdrop ? 16 : 70),
                safeRight: Number.isFinite(entry.safeRight) ? entry.safeRight : 14,
                safeBottom: Number.isFinite(entry.safeBottom) ? entry.safeBottom : 16
              };
          this._applyAbsPos(box, l, t, insets);
        }
      }
    }
    if (this._activePrompt?.box) {
      const pBox = this._activePrompt.box;
      if (pBox.style.left && pBox.style.top) {
        const pl = parseFloat(pBox.style.left);
        const pt = parseFloat(pBox.style.top);
        if (Number.isFinite(pl) && Number.isFinite(pt)) {
          this._applyAbsPos(pBox, pl, pt, {
            safeTop: 16,
            safeLeft: 12,
            safeRight: 12,
            safeBottom: 12,
            fallbackW: 340,
            fallbackH: 156
          });
        }
      }
    }
  }

  /**
   * Return true if an inline Studio prompt is currently active.
   */
  isPromptOpen() {
    return Boolean(this._activePrompt);
  }

  /**
   * Open a non-blocking, XSS-safe, draggable inline Studio prompt returning Promise<string | null>.
   */
  prompt({
    title = '',
    hint = '',
    defaultValue = '',
    placeholder = '',
    okText = 'OK',
    cancelText = 'Cancel',
    anchorEl = null,
    clientX = null,
    clientY = null
  } = {}) {
    if (typeof document === 'undefined' || !document.body) {
      return Promise.resolve(null);
    }
    if (this._activePrompt) {
      this._activePrompt.cancel();
    }

    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.id = 'studioInlinePrompt';
      box.className = 'studio-inline-prompt floating-panel';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      Object.assign(box.style, {
        position: 'fixed',
        zIndex: '260',
        background: 'var(--bg-panel, rgba(18, 25, 38, 0.96))',
        color: 'var(--txt, #f8fafc)',
        border: '1px solid var(--line-strong, rgba(148, 163, 184, 0.32))',
        borderRadius: '14px',
        padding: '12px 14px',
        width: '340px',
        maxWidth: 'calc(100vw - 32px)',
        boxShadow: '0 18px 44px rgba(2, 6, 23, 0.42)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px'
      });

      const head = document.createElement('div');
      head.className = 'sip-head';
      head.setAttribute('data-drag-handle', '');
      Object.assign(head.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        cursor: 'move',
        userSelect: 'none'
      });

      const titleEl = document.createElement('span');
      titleEl.className = 'sip-title';
      titleEl.textContent = String(title ?? '');
      Object.assign(titleEl.style, {
        fontSize: '13px',
        fontWeight: '600',
        lineHeight: '1.35',
        flex: '1'
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'sip-close';
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', String(cancelText || 'Cancel'));
      Object.assign(closeBtn.style, {
        background: 'transparent',
        border: 'none',
        color: 'inherit',
        fontSize: '18px',
        lineHeight: '1',
        padding: '2px 6px',
        borderRadius: '6px',
        cursor: 'pointer',
        opacity: '0.8'
      });

      head.appendChild(titleEl);
      head.appendChild(closeBtn);
      box.appendChild(head);

      const hintText = String(hint ?? '').trim();
      if (hintText) {
        const hintEl = document.createElement('div');
        hintEl.className = 'sip-hint';
        hintEl.textContent = String(hint);
        Object.assign(hintEl.style, {
          fontSize: '11.5px',
          lineHeight: '1.35',
          color: 'var(--txt-muted, rgba(148, 163, 184, 0.92))'
        });
        box.appendChild(hintEl);
      }

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'sip-input';
      input.value = String(defaultValue ?? '');
      input.placeholder = String(placeholder ?? '');
      input.autocomplete = 'off';
      input.spellcheck = false;
      Object.assign(input.style, {
        width: '100%',
        boxSizing: 'border-box',
        padding: '7px 10px',
        borderRadius: '8px',
        border: '1px solid var(--line-strong, rgba(148, 163, 184, 0.36))',
        background: 'var(--bg-input, rgba(15, 23, 42, 0.55))',
        color: 'inherit',
        fontSize: '13px',
        outline: 'none'
      });
      box.appendChild(input);

      const actions = document.createElement('div');
      actions.className = 'sip-actions';
      Object.assign(actions.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '8px',
        marginTop: '2px'
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'sip-btn ghost';
      cancelBtn.textContent = String(cancelText || 'Cancel');
      Object.assign(cancelBtn.style, {
        padding: '6px 12px',
        borderRadius: '8px',
        border: '1px solid var(--line, rgba(148, 163, 184, 0.28))',
        background: 'transparent',
        color: 'inherit',
        fontSize: '12.5px',
        fontWeight: '500',
        cursor: 'pointer'
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'sip-btn primary';
      okBtn.textContent = String(okText || 'OK');
      Object.assign(okBtn.style, {
        padding: '6px 14px',
        borderRadius: '8px',
        border: '1px solid transparent',
        background: 'var(--accent, #0ea5e9)',
        color: '#ffffff',
        fontSize: '12.5px',
        fontWeight: '600',
        cursor: 'pointer'
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(actions);

      document.body.appendChild(box);

      if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
        this.placeNearCursor(box, clientX, clientY, { fallbackW: 340, fallbackH: 156 });
      } else if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
        const r = anchorEl.getBoundingClientRect();
        if (r && r.width > 0) {
          this.placeNearCursor(box, r.left + r.width * 0.5, r.bottom + 8, { fallbackW: 340, fallbackH: 156 });
        } else {
          this.placeCentered(box, { fallbackW: 340, fallbackH: 156 });
        }
      } else {
        this.placeCentered(box, { fallbackW: 340, fallbackH: 156 });
      }

      let settled = false;
      let armed = false;
      const openedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let outsideDown = null;
      let dragState = null;

      const isInsideBox = (ev) => {
        const t = ev?.target;
        if (t && typeof box.contains === 'function' && box.contains(t)) return true;
        if (typeof ev?.composedPath === 'function' && ev.composedPath().includes(box)) return true;
        return false;
      };

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(armTimer);
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('pointermove', onHeadPointerMove);
          window.removeEventListener('pointerup', onHeadPointerUp);
          window.removeEventListener('pointercancel', onHeadPointerUp);
          window.removeEventListener('pointerdown', onOutsidePointerDown, true);
          window.removeEventListener('pointerup', onOutsidePointerUp, true);
          window.removeEventListener('keydown', onWindowEscape, true);
        }
        if (this._activePrompt && this._activePrompt.box === box) {
          this._activePrompt = null;
        }
        try {
          box.remove();
        } catch (_) {
          if (box.parentNode) box.parentNode.removeChild(box);
        }
        resolve(result === null || result === undefined ? null : String(result));
      };

      // Header drag with pointer capture clamped inside viewport
      const onHeadPointerDown = (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (e.target && typeof e.target.closest === 'function' && e.target.closest('button, input, select, textarea, a')) return;
        const rect = typeof box.getBoundingClientRect === 'function'
          ? box.getBoundingClientRect()
          : { left: 0, top: 0, width: 0, height: 0 };
        dragState = {
          pointerId: e.pointerId,
          startX: Number(e.clientX) || 0,
          startY: Number(e.clientY) || 0,
          origLeft: Number.isFinite(rect.left) && rect.left > 0 ? rect.left : (parseFloat(box.style.left) || 0),
          origTop: Number.isFinite(rect.top) && rect.top > 0 ? rect.top : (parseFloat(box.style.top) || 0),
          cachedW: Math.round(rect.width || box.offsetWidth || 340),
          cachedH: Math.round(rect.height || box.offsetHeight || 156),
          moved: false
        };
        box.classList.add('is-dragging');
        if (e.pointerId !== undefined && typeof head.setPointerCapture === 'function') {
          try { head.setPointerCapture(e.pointerId); } catch (_) {}
        }
        e.preventDefault?.();
      };

      const onHeadPointerUp = (e) => {
        if (!dragState) return;
        if (dragState.pointerId !== undefined && e?.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
        const cur = dragState;
        dragState = null;
        box.classList.remove('is-dragging');
        if (e?.type !== 'lostpointercapture' && cur.pointerId !== undefined && typeof head.releasePointerCapture === 'function') {
          try { head.releasePointerCapture(cur.pointerId); } catch (_) {}
        }
        if (cur.moved) {
          const l = parseFloat(box.style.left);
          const t = parseFloat(box.style.top);
          if (Number.isFinite(l) && Number.isFinite(t)) {
            this._applyAbsPos(box, l, t, {
              safeTop: 16,
              safeLeft: 12,
              safeRight: 12,
              safeBottom: 12,
              fallbackW: 340,
              fallbackH: 156
            });
          }
        }
      };

      const onHeadPointerMove = (e) => {
        if (!dragState) return;
        if (dragState.pointerId !== undefined && e.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
        if (e.buttons === 0) {
          onHeadPointerUp(e);
          return;
        }
        const dx = (Number(e.clientX) || 0) - dragState.startX;
        const dy = (Number(e.clientY) || 0) - dragState.startY;
        dragState.moved = true;
        this._applyAbsPos(box, dragState.origLeft + dx, dragState.origTop + dy, {
          safeTop: 16,
          safeLeft: 12,
          safeRight: 12,
          safeBottom: 12,
          fallbackW: 340,
          fallbackH: 156,
          cachedW: dragState.cachedW,
          cachedH: dragState.cachedH
        });
      };

      head.addEventListener('pointerdown', onHeadPointerDown);
      head.addEventListener('pointermove', onHeadPointerMove);
      head.addEventListener('pointerup', onHeadPointerUp);
      head.addEventListener('pointercancel', onHeadPointerUp);
      head.addEventListener('lostpointercapture', onHeadPointerUp);

      // Keyboard isolation: prevent Delete / Backspace / WASD / R / Space from leaking into 3D viewport shortcuts
      box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault?.();
          finish(input.value);
        } else if (e.key === 'Escape') {
          e.preventDefault?.();
          finish(null);
        }
      });
      box.addEventListener('keyup', (e) => e.stopPropagation());
      box.addEventListener('keypress', (e) => e.stopPropagation());

      closeBtn.addEventListener('click', (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        finish(null);
      });
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        finish(null);
      });
      okBtn.addEventListener('click', (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        finish(input.value);
      });

      const onOutsidePointerDown = (e) => {
        if (!armed) return;
        if (Number.isFinite(e?.timeStamp) && e.timeStamp > 0 && e.timeStamp < openedAt - 1) return;
        if (e.button !== undefined && e.button !== 0) {
          outsideDown = null;
          return;
        }
        if (isInsideBox(e)) {
          outsideDown = null;
          return;
        }
        outsideDown = { x: Number(e.clientX) || 0, y: Number(e.clientY) || 0 };
      };

      const onOutsidePointerUp = (e) => {
        const down = outsideDown;
        outsideDown = null;
        if (!armed || !down) return;
        if (e.button !== undefined && e.button !== 0) return;
        if (isInsideBox(e)) return;
        const ux = Number(e.clientX) || 0;
        const uy = Number(e.clientY) || 0;
        if (Math.hypot(ux - down.x, uy - down.y) < 5) {
          finish(null);
        }
      };

      const onWindowEscape = (e) => {
        if (!isInsideBox(e) && e.key === 'Escape') {
          e.preventDefault?.();
          e.stopPropagation?.();
          finish(null);
        }
      };

      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pointermove', onHeadPointerMove);
        window.addEventListener('pointerup', onHeadPointerUp);
        window.addEventListener('pointercancel', onHeadPointerUp);
        window.addEventListener('pointerdown', onOutsidePointerDown, true);
        window.addEventListener('pointerup', onOutsidePointerUp, true);
        window.addEventListener('keydown', onWindowEscape, true);
      }

      const armTimer = setTimeout(() => {
        armed = true;
      }, 0);

      this._activePrompt = {
        box,
        input,
        openedAt,
        cancel: () => finish(null),
        submit: () => finish(input.value)
      };

      const focusInput = () => {
        if (settled) return;
        try {
          input.focus?.();
          input.select?.();
        } catch (_) {}
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(focusInput);
      } else {
        setTimeout(focusInput, 0);
      }
    });
  }

  /**
   * Đóng cửa sổ nổi trên cùng khi nhấn Escape. Trả về true nếu đã đóng ít nhất 1 cửa sổ.
   */
  closeTopmost() {
    if (this._activePrompt) {
      this._activePrompt.cancel();
      return true;
    }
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
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('resize', () => this.clampAll());

    // Chạm ra vùng trống / ngoài popup để tự đóng (phân biệt rõ click ngắn < 5px vs kéo xoay 3D!)
    // Lưu trạng thái insideIds & ignoredIds ngay tại thời điểm pointerdown để tránh đóng nhầm
    // khi phần tử vừa bấm bị re-render (detach khỏi DOM) trước sự kiện pointerup!
    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) { this._outsideTrack = null; return; }
      const tgt = e.target;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const inActivePrompt = Boolean(
        (this._activePrompt?.box && (this._activePrompt.box.contains(tgt) || path.includes(this._activePrompt.box))) ||
        (tgt && typeof tgt.closest === 'function' && tgt.closest('#studioInlinePrompt, .studio-inline-prompt'))
      );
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
      this._outsideTrack = { x: e.clientX, y: e.clientY, target: tgt, insideIds, ignoredIds, backdropHitIds, inActivePrompt };
    }, true);

    window.addEventListener('pointerup', (e) => {
      const tr = this._outsideTrack;
      this._outsideTrack = null;
      if (!tr || e.button !== 0) return;
      if (Math.hypot(e.clientX - tr.x, e.clientY - tr.y) > 5) return; // Đang kéo xoay/pan 3D -> không đóng!
      if (tr.inActivePrompt) return;

      const tgt = tr.target;
      if (!tgt || !tgt.closest) return;
      if (tgt.closest('#studioInlinePrompt, .studio-inline-prompt')) return;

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
