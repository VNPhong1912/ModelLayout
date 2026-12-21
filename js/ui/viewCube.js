// ==========================================================================
// Minimal Standalone CSS 3D ViewCube (TOP / BOT / FRONT / BACK / LEFT / RIGHT)
// Floating clean 3D cube only — zero wrapper box, zero extra buttons.
// Click any face or top corner to snap; drag cube to orbit; double-click = Home ISO.
// ==========================================================================

export class ViewCube3D {
  constructor(rootEl, scene3d, opts = {}) {
    this.rootEl = rootEl;
    this.scene3d = scene3d;
    this.onViewSelect = opts.onViewSelect || null;
    this._built = false;
    this._drag = null;
    this._suppressClickUntil = 0;

    if (this.rootEl) {
      this._build();
      this._bind();
    }
  }

  _build() {
    if (this._built) return;
    this._built = true;
    this.rootEl.innerHTML = `
      <div class="vc-stage" id="vcStage" title="Click face · Drag to orbit · Double-click Home">
        <div class="vc-cube" id="vcCube">
          <div class="vc-face vc-front" data-vc-view="front"><span>FRONT</span></div>
          <div class="vc-face vc-back"  data-vc-view="back"><span>BACK</span></div>
          <div class="vc-face vc-right" data-vc-view="right"><span>RIGHT</span></div>
          <div class="vc-face vc-left"  data-vc-view="left"><span>LEFT</span></div>
          <div class="vc-face vc-top"   data-vc-view="top">
            <span>TOP</span>
            <button type="button" class="vc-corner nw" data-vc-view="iso_nw" title="ISO NW"></button>
            <button type="button" class="vc-corner ne" data-vc-view="iso_ne" title="ISO NE"></button>
            <button type="button" class="vc-corner sw" data-vc-view="iso_sw" title="ISO SW"></button>
            <button type="button" class="vc-corner se" data-vc-view="iso_se" title="ISO SE"></button>
          </div>
          <div class="vc-face vc-bot"   data-vc-view="bottom"><span>BOT</span></div>
        </div>
      </div>
    `;
    this.cubeEl = this.rootEl.querySelector('#vcCube');
    this.stageEl = this.rootEl.querySelector('#vcStage');
  }

  _bind() {
    const endDrag = (e) => {
      if (!this._drag) return;
      if (
        e &&
        e.pointerId !== undefined &&
        this._drag.pointerId !== undefined &&
        e.pointerId !== this._drag.pointerId
      ) {
        return;
      }
      const { captured, pointerId, moved } = this._drag;
      this._drag = null;
      if (captured && e?.type !== 'lostpointercapture' && pointerId !== undefined) {
        try { this.stageEl?.releasePointerCapture?.(pointerId); } catch (_) {}
      }
      if (moved) this._suppressClickUntil = Date.now() + 180;
    };

    this.stageEl?.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this._drag = {
        pointerId: e.pointerId,
        sx: e.clientX,
        sy: e.clientY,
        lx: e.clientX,
        ly: e.clientY,
        moved: false,
        captured: false
      };
    });

    const onPointerMove = (e) => {
      if (!this._drag) return;
      if (
        e.pointerId !== undefined &&
        this._drag.pointerId !== undefined &&
        e.pointerId !== this._drag.pointerId
      ) {
        return;
      }
      if (e.buttons === 0) {
        endDrag(e);
        return;
      }
      const dx = e.clientX - this._drag.lx;
      const dy = e.clientY - this._drag.ly;
      this._drag.lx = e.clientX;
      this._drag.ly = e.clientY;
      if (!this._drag.moved && Math.hypot(e.clientX - this._drag.sx, e.clientY - this._drag.sy) > 5) {
        this._drag.moved = true;
        if (!this._drag.captured && this._drag.pointerId !== undefined) {
          this._drag.captured = true;
          try { this.stageEl?.setPointerCapture?.(this._drag.pointerId); } catch (_) {}
        }
      }
      if (this._drag.moved) {
        this.scene3d?.orbitByScreenDelta?.(dx * 1.4, dy * 1.4);
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
    }
    this.stageEl?.addEventListener('lostpointercapture', endDrag);

    this.stageEl?.addEventListener('click', (e) => {
      if (Date.now() < this._suppressClickUntil) return;
      const target = e.target.closest('[data-vc-view]');
      if (!target) return;
      e.stopPropagation();
      const viewId = target.dataset.vcView;
      if (this.onViewSelect) this.onViewSelect(viewId);
      else this.scene3d?.flyToStandardView?.(viewId);
    });

    this.stageEl?.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (this.onViewSelect) this.onViewSelect('iso');
      else this.scene3d?.flyToStandardView?.('iso');
    });
  }

  syncFromCamera(camera) {
    if (!camera || !this.cubeEl) return;
    camera.updateMatrixWorld?.(true);
    if (camera.matrixWorldInverse && camera.matrixWorld) {
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    }
    const e = camera.matrixWorldInverse?.elements;
    if (!e || e.length < 16) return;

    // Convert Three.js Y-up view rotation matrix to CSS Y-down 3D matrix3d (column-major)
    const f = (v) => (Math.abs(v) < 1e-6 ? 0 : Number(v.toFixed(5)));
    const mCss = [
      f(e[0]),  f(-e[1]), f(e[2]),  0,
      f(-e[4]), f(e[5]),  f(-e[6]), 0,
      f(e[8]),  f(-e[9]), f(e[10]), 0,
      0,        0,        0,        1
    ];
    this.cubeEl.style.transform = `matrix3d(${mCss.join(',')})`;
  }
}
