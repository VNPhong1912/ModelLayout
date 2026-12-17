// ==========================================================================
// Hộp thoại Nhập Part Đa Định Dạng (DWG, DXF, STEP, IGES, GLB, GLTF, OBJ, STL)
// Kéo thả file từ máy tính vào là tự đo kích thước, giảm lưới i5, tạo icon & lưu vào parts/
// ==========================================================================

import { DOMAINS, MOUNT_TYPES } from '../core/catalog.js';
import { loadLibrary } from '../core/library.js';
import { t, getLocalizedDomain, getLocalizedMount, onLangChange } from '../core/i18n.js';
import { saveCustomPartIdb } from '../io/idbAssetStore.js';
import { parseDxfDocument, flattenDxfToPolylines, buildExtrudedGroupFromDxf2D } from './dxfReader.js';
import { loadStepOrIgesBuffer, loadStandard3DBuffer } from './stepReader.js';
import {
  normalizeModelRoot,
  simplifyGroupForI5,
  computeTopDownSymbol2D,
  renderThumbnailDataUrl,
  exportRootToGlbBase64
} from './normalize.js';

function tr(key, fallback, vars = null) {
  const val = t(key, vars);
  return val && val !== key ? val : fallback;
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export class PartImportController {
  constructor(store, getThreeFn, callbacks = {}) {
    this.store = store;
    this.getThree = getThreeFn;
    this.cb = callbacks; // { onToast, onImported }

    this.modal = document.getElementById('modalImportPart');
    this.previewCanvas = document.getElementById('impPreviewCanvas');

    // Dữ liệu phiên đang nhập
    this.rawKind = null;        // 'dxf' | '3d'
    this.dxfDoc = null;
    this.raw3dGroup = null;
    this.normalizedRoot = null;
    this.symbol2d = null;
    this.rotXSteps = 0;
    this.triStats = { originalTriangles: 0, finalTriangles: 0 };
    this.sourceFileName = '';

    this._previewRenderer = null;
    this._previewScene = null;
    this._previewCam = null;
    this._previewGroup = null;
    this._previewAngle = 0.55;

    if (this.modal) this._bindUI();
  }

  _ensurePreview3D() {
    const THREE = this.getThree();
    if (!THREE || this._previewRenderer) return;

    this._previewRenderer = new THREE.WebGLRenderer({
      canvas: this.previewCanvas,
      antialias: true,
      alpha: true
    });
    this._previewScene = new THREE.Scene();
    this._previewScene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 1.05);
    dir.position.set(6, 10, 8);
    this._previewScene.add(dir);

    const grid = new THREE.GridHelper(6, 12, 0x38bdf8, 0x1e293b);
    this._previewScene.add(grid);

    this._previewGroup = new THREE.Group();
    this._previewScene.add(this._previewGroup);
    this._previewCam = new THREE.PerspectiveCamera(38, 1.3, 0.02, 200);

    // Kéo chuột xoay xem trước model 3D trong hộp thoại
    let drag = false, lx = 0;
    this.previewCanvas.addEventListener('pointerdown', (e) => {
      drag = true; lx = e.clientX;
      this.previewCanvas.setPointerCapture(e.pointerId);
    });
    this.previewCanvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this._previewAngle += (e.clientX - lx) * 0.012;
      lx = e.clientX;
      this._renderPreview();
    });
    this.previewCanvas.addEventListener('pointerup', () => { drag = false; });
  }

  _renderPreview() {
    const THREE = this.getThree();
    if (!THREE || !this._previewRenderer || !this.normalizedRoot) return;

    const rect = this.previewCanvas.getBoundingClientRect();
    const w = Math.max(240, rect.width || 320);
    const h = Math.max(200, rect.height || 240);
    this._previewRenderer.setSize(w, h, false);
    this._previewCam.aspect = w / h;
    this._previewCam.updateProjectionMatrix();

    while (this._previewGroup.children.length) {
      this._previewGroup.remove(this._previewGroup.children[0]);
    }
    const copy = this.normalizedRoot.clone(true);
    this._previewGroup.add(copy);

    const box = new THREE.Box3().setFromObject(copy);
    const center = new THREE.Vector3();
    const span = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(span);
    const r = Math.max(0.2, Math.hypot(span.x, span.y, span.z) * 0.5);
    const dist = r * 2.5;

    this._previewCam.position.set(
      center.x + Math.cos(this._previewAngle) * dist,
      center.y + dist * 0.58,
      center.z + Math.sin(this._previewAngle) * dist
    );
    this._previewCam.lookAt(center);
    this._previewRenderer.render(this._previewScene, this._previewCam);
  }

  openPicker() {
    document.getElementById('inpImportPartFile')?.click();
  }

  async importFile(file) {
    const THREE = this.getThree();
    if (!THREE) {
      this.cb.onToast?.('Đang khởi tạo 3D, thử lại sau 1 giây.', true);
      return;
    }
    if (!file) return;

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    this.sourceFileName = file.name;
    this.rotXSteps = 0;

    this.modal.classList.remove('hidden');
    this._setStatus(`Đang đọc file "${file.name}"…`, false);
    this._ensurePreview3D();

    try {
      const buf = await file.arrayBuffer();

      if (ext === 'dwg') {
        this._setStatus('Đang chuyển DWG sang DXF qua server.py (ODA Converter)…', false);
        const staticDwgMsg = tr(
          'imp_err_dwg_static',
          'Định dạng DWG cần máy chủ chuyển đổi; hãy dùng DXF, STEP, STL, OBJ hoặc GLB.'
        );
        let resp = null;
        try {
          resp = await fetch('/api/convert/dwg', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileBase64: arrayBufferToBase64(buf) })
          });
        } catch (_) {
          throw new Error(staticDwgMsg);
        }
        const ct = resp.headers?.get?.('content-type') || '';
        let data = null;
        if (ct.includes('application/json')) {
          try {
            data = await resp.json();
          } catch (_) {
            data = null;
          }
        }
        if (!resp.ok || !data?.ok || !data?.dxf) {
          throw new Error(data?.error || staticDwgMsg);
        }
        await this._prepareFromDxfText(data.dxf, baseName);
      } else if (ext === 'dxf') {
        const text = new TextDecoder('utf-8').decode(buf);
        await this._prepareFromDxfText(text, baseName);
      } else if (['step', 'stp', 'iges', 'igs'].includes(ext)) {
        this._setStatus('Đang giải mã khối CAD B-Rep STEP/IGES (lần đầu mất vài giây)…', false);
        const grp = await loadStepOrIgesBuffer(THREE, buf, ext);
        this._prepareFrom3DGroup(grp, baseName, 1);
      } else if (['glb', 'gltf', 'obj', 'stl'].includes(ext)) {
        const grp = await loadStandard3DBuffer(THREE, buf, ext);
        this._prepareFrom3DGroup(grp, baseName, null);
      } else {
        throw new Error(`Định dạng .${ext} chưa hỗ trợ. Hãy dùng STEP/IGES, DXF/DWG, GLB/GLTF, OBJ hoặc STL.`);
      }
    } catch (err) {
      this._setStatus(err.message || String(err), true);
    }
  }

  async _prepareFromDxfText(dxfText, baseName) {
    this.rawKind = 'dxf';
    this.dxfDoc = parseDxfDocument(dxfText);
    this.raw3dGroup = null;

    document.getElementById('impName').value = baseName;
    document.getElementById('imp2dRow').classList.remove('hidden');
    document.getElementById('impBtnRotX').classList.add('hidden');

    // Điền danh sách Block nếu file DXF chứa nhiều Block thư viện
    const blkSel = document.getElementById('impDxfBlock');
    const opts = [`<option value="">Toàn bộ bản vẽ (${this.dxfDoc.modelEntities.length} nét)</option>`];
    for (const b of this.dxfDoc.blockList) {
      opts.push(`<option value="${b.name}">Block: ${b.name} (${b.entityCount} nét)</option>`);
    }
    blkSel.innerHTML = opts.join('');
    // Nếu ENTITIES trống mà có BLOCK thì chọn sẵn Block lớn nhất
    if (!this.dxfDoc.modelEntities.length && this.dxfDoc.blockList.length) {
      blkSel.value = this.dxfDoc.blockList[0].name;
    }

    const unitSel = document.getElementById('impDxfUnit');
    const uScale = this.dxfDoc.unitScaleMm;
    unitSel.value = [1, 10, 25.4, 1000].includes(uScale) ? String(uScale) : '1';

    this._rebuildDxfPreview(true);
  }

  _rebuildDxfPreview(updateDimInputs = false) {
    const THREE = this.getThree();
    if (!this.dxfDoc || !THREE) return;

    const blkName = document.getElementById('impDxfBlock').value || null;
    const unitScale = parseFloat(document.getElementById('impDxfUnit').value) || 1;
    const extrudeH = Math.max(30, parseFloat(document.getElementById('impExtrudeH').value) || 750);
    const color = document.getElementById('impColor').value || '#38bdf8';

    const flat = flattenDxfToPolylines(this.dxfDoc, blkName, unitScale);
    const extruded = buildExtrudedGroupFromDxf2D(THREE, flat, extrudeH, color);
    const norm = normalizeModelRoot(THREE, extruded, { unitFactor: 1 });
    this.triStats = simplifyGroupForI5(THREE, norm.root, 20000);

    this.normalizedRoot = norm.root;
    this.symbol2d = flat.symbol2d;

    if (updateDimInputs) {
      document.getElementById('impL').value = norm.sizeMm.l;
      document.getElementById('impW').value = norm.sizeMm.w;
      document.getElementById('impH').value = extrudeH;
      if (blkName) document.getElementById('impName').value = blkName.replace(/[_-]+/g, ' ');
    }

    this._setStatus(
      `Bản vẽ 2D → Khối 3D (${flat.symbol2d.polylines.length} nét CAD • ${this.triStats.finalTriangles.toLocaleString()} tam giác)`,
      false
    );
    this._renderPreview();
  }

  _prepareFrom3DGroup(group, baseName, fixedUnitFactor) {
    const THREE = this.getThree();
    this.rawKind = '3d';
    this.raw3dGroup = group;
    this.dxfDoc = null;

    document.getElementById('impName').value = baseName;
    document.getElementById('imp2dRow').classList.add('hidden');
    document.getElementById('impBtnRotX').classList.remove('hidden');

    const norm = normalizeModelRoot(THREE, group, {
      unitFactor: fixedUnitFactor,
      rotX90: this.rotXSteps
    });
    this.triStats = simplifyGroupForI5(THREE, norm.root, 20000);
    this.normalizedRoot = norm.root;
    this.symbol2d = computeTopDownSymbol2D(THREE, norm.root);

    document.getElementById('impL').value = norm.sizeMm.l;
    document.getElementById('impW').value = norm.sizeMm.w;
    document.getElementById('impH').value = norm.sizeMm.h;

    const reducedNote = this.triStats.originalTriangles > this.triStats.finalTriangles
      ? `đã tối ưu i5 từ ${this.triStats.originalTriangles.toLocaleString()} → ${this.triStats.finalTriangles.toLocaleString()} tam giác`
      : `${this.triStats.finalTriangles.toLocaleString()} tam giác`;
    this._setStatus(`Model 3D sẵn sàng (${reducedNote})`, false);
    this._renderPreview();
  }

  _applyManualDimensions() {
    const THREE = this.getThree();
    if (!this.normalizedRoot || !THREE) return;
    const l = Math.max(30, parseFloat(document.getElementById('impL').value) || 1000);
    const w = Math.max(30, parseFloat(document.getElementById('impW').value) || 1000);
    const h = Math.max(30, parseFloat(document.getElementById('impH').value) || 800);

    const src = this.rawKind === '3d' && this.raw3dGroup ? this.raw3dGroup : this.normalizedRoot;
    const norm = normalizeModelRoot(THREE, src, {
      unitFactor: 1,
      rotX90: this.rawKind === '3d' ? this.rotXSteps : 0,
      targetSizeMm: { l, w, h }
    });
    simplifyGroupForI5(THREE, norm.root, 20000);
    this.normalizedRoot = norm.root;
    if (this.rawKind === '3d') {
      this.symbol2d = computeTopDownSymbol2D(THREE, norm.root);
    }
    this._renderPreview();
  }

  _setStatus(msg, isError) {
    const el = document.getElementById('impStatus');
    el.textContent = msg;
    el.style.color = isError ? '#f87171' : '#38bdf8';
  }

  _refreshSelectLabels() {
    const domSel = document.getElementById('impDomain');
    if (domSel) {
      const prevD = domSel.value;
      domSel.innerHTML = DOMAINS.map(d => `<option value="${d.id}">${d.icon} ${getLocalizedDomain(d.id, d.name)}</option>`).join('');
      if (prevD) domSel.value = prevD;
    }
    const mountSel = document.getElementById('impMount');
    if (mountSel) {
      const prevM = mountSel.value;
      mountSel.innerHTML = MOUNT_TYPES.map(m => `<option value="${m.id}">${getLocalizedMount(m.id, m.name)}</option>`).join('');
      if (prevM) mountSel.value = prevM;
    }
  }

  _bindUI() {
    this._refreshSelectLabels();
    onLangChange(() => this._refreshSelectLabels());
    const mountSel = document.getElementById('impMount');
    mountSel.addEventListener('change', () => {
      const m = mountSel.value;
      const elevInp = document.getElementById('impElevation');
      if (m === 'ceiling' && Number(elevInp.value) === 0) elevInp.value = '2800';
      else if (m === 'wall' && Number(elevInp.value) === 0) elevInp.value = '1200';
      else if (m === 'floor') elevInp.value = '0';
    });

    document.getElementById('inpImportPartFile').addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.importFile(f);
      e.target.value = '';
    });

    ['impDxfBlock', 'impDxfUnit', 'impColor'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => {
        if (this.rawKind === 'dxf') this._rebuildDxfPreview(id !== 'impColor');
      });
    });

    document.getElementById('impExtrudeH').addEventListener('change', (e) => {
      document.getElementById('impH').value = e.target.value;
      if (this.rawKind === 'dxf') this._rebuildDxfPreview(false);
    });

    ['impL', 'impW', 'impH'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => this._applyManualDimensions());
    });

    document.getElementById('impBtnRotX').addEventListener('click', () => {
      if (this.rawKind !== '3d' || !this.raw3dGroup) return;
      this.rotXSteps = (this.rotXSteps + 1) % 4;
      this._prepareFrom3DGroup(this.raw3dGroup, document.getElementById('impName').value, null);
    });

    document.getElementById('impBtnClose').addEventListener('click', () => {
      this.modal.classList.add('hidden');
    });

    document.getElementById('impBtnSave').addEventListener('click', async () => {
      const THREE = this.getThree();
      if (!this.normalizedRoot || !THREE) {
        this._setStatus('Hãy chọn một file CAD/3D hợp lệ trước khi lưu.', true);
        return;
      }

      const btn = document.getElementById('impBtnSave');
      btn.disabled = true;
      this._setStatus('Đang đóng gói GLB, tạo ảnh đại diện và lưu vào thư viện…', false);

      try {
        const l = Math.max(20, Math.round(Number(document.getElementById('impL').value) || 1000));
        const w = Math.max(20, Math.round(Number(document.getElementById('impW').value) || 1000));
        const h = Math.max(20, Math.round(Number(document.getElementById('impH').value) || 800));

        const thumbDataUrl = renderThumbnailDataUrl(THREE, this.normalizedRoot, 256);
        const glbBase64 = await exportRootToGlbBase64(this.normalizedRoot);

        const domSel = document.getElementById('impDomain');
        const mountSelNow = document.getElementById('impMount');
        const tagsRaw = document.getElementById('impTags').value || '';
        const partPayload = {
          name: document.getElementById('impName').value.trim() || 'Part Mới',
          domain: domSel?.value || DOMAINS[0]?.id || 'factory',
          category: document.getElementById('impCategory').value.trim() || 'Chung',
          tags: tagsRaw.split(',').map(s => s.trim()).filter(Boolean),
          color: document.getElementById('impColor').value || '#38bdf8',
          size: { l, w, h },
          mount: mountSelNow?.value || 'floor',
          elevation: Math.round(Number(document.getElementById('impElevation').value) || 0),
          hasPorts: document.getElementById('impHasPorts').checked,
          symbol2d: this.symbol2d || { polylines: [], circles: [] },
          source: {
            file: this.sourceFileName,
            license: document.getElementById('impLicense').value.trim() || 'Nội bộ'
          },
          stats: {
            triangles: this.triStats.finalTriangles,
            originalTriangles: this.triStats.originalTriangles
          }
        };

        let savedPart = null;
        let savedViaIdb = false;
        let serverRes = null;

        try {
          const resp = await fetch('/api/parts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              part: partPayload,
              glbBase64,
              thumbBase64: thumbDataUrl
            })
          });
          if (resp.ok) {
            const ct = resp.headers?.get?.('content-type') || '';
            if (ct.includes('application/json')) {
              const data = await resp.json();
              if (data?.ok && data?.part) {
                serverRes = data;
              }
            }
          }
        } catch (_) {
          // Chế độ web tĩnh hoặc ngoại tuyến: chuyển sang lưu IndexedDB
        }

        if (serverRes?.part) {
          savedPart = serverRes.part;
        } else {
          const idbRes = await saveCustomPartIdb(partPayload, glbBase64, thumbDataUrl);
          if (!idbRes || idbRes.ok === false || !idbRes.part) {
            throw new Error(idbRes?.error || 'Không lưu được Part vào bộ nhớ trình duyệt (IndexedDB).');
          }
          const partId = idbRes.part.id;
          const glbUri = idbRes.glbUrl || `idb://glb/${partId}`;
          savedPart = {
            ...idbRes.part,
            base: '',
            model: glbUri,
            glbUrl: glbUri,
            thumb: idbRes.part.thumb || idbRes.part.thumbUrl || thumbDataUrl || null
          };
          savedViaIdb = true;
        }

        await loadLibrary(this.store);
        this.modal.classList.add('hidden');
        const toastMsg = savedViaIdb
          ? `${tr('imp_saved_idb', 'Đã lưu Part tùy chỉnh vào bộ nhớ trình duyệt (IndexedDB)')}: "${savedPart.name}"`
          : `Đã lưu "${savedPart.name}" vào thư viện parts/${savedPart.domain}/${savedPart.id}/`;
        this.cb.onToast?.(toastMsg);
        this.cb.onImported?.(savedPart);
      } catch (err) {
        this._setStatus(err.message || String(err), true);
      } finally {
        btn.disabled = false;
      }
    });
  }
}
