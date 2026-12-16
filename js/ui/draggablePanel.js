// ==========================================================================
// Tiện ích Kéo Di Chuyển Bảng Nổi (giới hạn an toàn trong khung nhìn + nhớ vị trí)
// ==========================================================================

export function makeDraggablePanel(panelEl, handleEl, opts = {}) {
  if (!panelEl || !handleEl) return { resetPosition: () => {}, clampToViewport: () => {} };

  const margin = Number.isFinite(opts.margin) ? opts.margin : 12;
  const storageKey = opts.storageKey || '';

  const applyPos = (left, top) => {
    const r = panelEl.getBoundingClientRect();
    const w = r.width || panelEl.offsetWidth || 260;
    const h = r.height || panelEl.offsetHeight || 120;
    const maxL = Math.max(margin, window.innerWidth - w - margin);
    const maxT = Math.max(margin, window.innerHeight - h - margin);
    const cl = Math.max(margin, Math.min(maxL, Math.round(left)));
    const ct = Math.max(margin, Math.min(maxT, Math.round(top)));
    panelEl.style.left = `${cl}px`;
    panelEl.style.top = `${ct}px`;
    panelEl.style.right = 'auto';
    panelEl.style.bottom = 'auto';
    panelEl.style.transform = 'none';
    return { left: cl, top: ct };
  };

  const resetPosition = () => {
    panelEl.style.left = '';
    panelEl.style.top = '';
    panelEl.style.right = '';
    panelEl.style.bottom = '';
    panelEl.style.transform = '';
    panelEl.classList.remove('is-custom-pos');
    if (storageKey) {
      try { localStorage.removeItem(storageKey); } catch (_) {}
    }
    opts.onReset?.();
  };

  const clampToViewport = () => {
    if (!panelEl.classList.contains('is-custom-pos')) return;
    const l = parseFloat(panelEl.style.left);
    const t = parseFloat(panelEl.style.top);
    if (Number.isFinite(l) && Number.isFinite(t)) applyPos(l, t);
  };

  if (storageKey) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        panelEl.classList.add('is-custom-pos');
        requestAnimationFrame(() => applyPos(saved.left, saved.top));
      }
    } catch (_) {}
  }

  let drag = null;
  handleEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, input, select, textarea, a, label')) return;
    const rect = panelEl.getBoundingClientRect();
    drag = {
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      moved: false
    };
  });

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      panelEl.classList.add('is-dragging', 'is-custom-pos');
    }
    if (!drag.moved) return;
    applyPos(drag.origLeft + dx, drag.origTop + dy);
  });

  window.addEventListener('pointerup', () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    panelEl.classList.remove('is-dragging');
    if (moved && storageKey) {
      const l = parseFloat(panelEl.style.left);
      const t = parseFloat(panelEl.style.top);
      if (Number.isFinite(l) && Number.isFinite(t)) {
        try { localStorage.setItem(storageKey, JSON.stringify({ left: l, top: t })); } catch (_) {}
      }
    }
  });

  handleEl.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, input, select, textarea, a, label')) return;
    resetPosition();
  });

  window.addEventListener('resize', clampToViewport);

  return { resetPosition, clampToViewport };
}
