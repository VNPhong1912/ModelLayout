// ==========================================================================
// Bộ Điều Phối Chính — Web Factory Studio (Mini-CAD 2D + Digital Twin 3D)
// ==========================================================================

import { CATALOG_CATEGORIES } from './core/catalog.js';
import { uid } from './core/schema.js';
import { loadLibrary } from './core/library.js';
import { FactoryStore } from './core/state.js';
import { CadCanvas2D } from './cad2d/canvas2d.js';
import { FloorDewarpController } from './cad2d/homography.js';
import { FactoryScene3D } from './view3d/scene3d.js';
import { describeIsolateTarget, createBookmarkFromCurrentView } from './view3d/visibility.js';
import {
  exportProjectJson,
  exportAutoCadDxf,
  exportModel3D,
  exportScreenshotPng,
  parseAndValidateProjectJson
} from './io/projectStore.js';
import { t } from './core/i18n.js';

const store = new FactoryStore();
let toastTimer = null;

function showToast(msg, critical = false) {
  if (!critical || !msg) return;
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

// ==================== KHỞI TẠO 2 ENGINE (2D CAD & 3D DIGITAL TWIN) ====================
const cad2d = new CadCanvas2D(document.getElementById('cadCanvas'), store, {
  onCursorMove: (wx, wy) => {
    const xm = (wx / 1000).toFixed(2);
    const ym = (wy / 1000).toFixed(2);
    document.getElementById('cursorCoords').textContent =
      `X: ${Math.round(wx)} mm | Y: ${Math.round(wy)} mm (${xm}m, ${ym}m)`;
  },
  onZoomChange: (label) => {
    document.getElementById('badge2dZoom').textContent = label;
  },
  onRequestTool: (toolName) => setTool(toolName)
});

const scene3d = new FactoryScene3D(document.getElementById('threeCanvas'), store, {
  onEngineReady: (engineName) => {
    document.getElementById('badge3dEngine').textContent = engineName;
  }
});

const floorDewarp = new FloorDewarpController(store, showToast);

// ==================== QUẢN LÝ CÔNG CỤ VẼ CAD ====================
const TOOL_HINTS = {
  select:   'Chọn & Kéo thiết bị (Giữ Shift chọn nhiều, quét chuột để chọn vùng, phím R xoay 90°)',
  pan:      'Kéo chuột để trượt mặt bằng 2D (Hoặc giữ Space / Chuột phải ở bất kỳ công cụ nào)',
  place:    'Click lên bản vẽ để đặt Part (Tự động hít nam châm nối băng tải • Phím R xoay 90° • Esc thoát)',
  conveyor: 'Click điểm đầu và kéo tới điểm cuối để sinh Băng tải đúng chiều dài (Esc thoát)',
  wall:     'Click từng điểm để vẽ Tường xưởng (Double-click hoặc Chuột phải để kết thúc)',
  walkway:  'Click từng điểm để kẻ Hành lang an toàn & Đường xe nâng 2.4m (Double-click để kết thúc)',
  measure:  'Click điểm 1 và điểm 2 để đo khoảng cách chuẩn milimet DIST (Esc xóa thước)'
};

function setTool(toolName, template = null) {
  if (cad2d.polyDraft && toolName !== store.activeTool) {
    cad2d.finishActiveDraft();
  }
  store.activeTool = toolName;
  store.placingTemplate = template;
  cad2d.measurePts = [];
  cad2d.activeSnapVisual = null;

  document.querySelectorAll('#toolRibbon .btn[data-tool]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tool === toolName);
  });
  document.querySelectorAll('.part-card').forEach(card => {
    card.classList.toggle('placing', Boolean(template && card.dataset.tplId === template.tplId));
  });

  document.getElementById('statusHint').textContent = TOOL_HINTS[toolName] || 'Sẵn sàng';
  cad2d.requestDraw();
}

// ==================== RENDER CÂY NHÀ MÁY (SHOW / HIDE / ISOLATE) ====================
function renderFactoryTree() {
  const container = document.getElementById('factoryTree');
  container.innerHTML = '';

  const isoBanner = document.getElementById('isolateBanner');
  const isoDesc = describeIsolateTarget(store);
  if (isoDesc) {
    isoBanner.classList.remove('hidden');
    document.getElementById('isolateText').textContent = `🎯 Đang chỉ Show: ${isoDesc}`;
  } else {
    isoBanner.classList.add('hidden');
  }

  for (const zone of store.factory.zones) {
    const zPartsCount = store.factory.parts.filter(p => p.zoneId === zone.id).length;
    const isZoneIso = store.isolateTarget?.kind === 'zone' && store.isolateTarget.id === zone.id;
    const isActiveZone = store.activeZoneId === zone.id;

    const zRow = document.createElement('div');
    zRow.className = `tree-node ${isActiveZone ? 'selected' : ''} ${isZoneIso ? 'isolated' : ''}`;
    zRow.innerHTML = `
      <div class="tree-label">
        <span class="color-dot" style="background:${zone.color || '#0ea5e9'}"></span>
        <span class="name" style="font-weight:600;">${zone.name}</span>
        <span class="mono" style="font-size:10.5px; color:var(--text-dim);">(${zPartsCount})</span>
      </div>
      <div class="tree-actions">
        <button class="icon-btn ${isZoneIso ? 'solo-on' : ''}" data-act="iso-zone" title="Chỉ Show Khu Xưởng này (Isolate)">🎯</button>
        <button class="icon-btn" data-act="vis-zone" title="Ẩn / Hiện Xưởng">${zone.visible === false ? '🚫' : '👁'}</button>
      </div>
    `;

    zRow.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'iso-zone') {
        store.setIsolate({ kind: 'zone', id: zone.id });
        if (store.isolateTarget) scene3d.frameVisibleOrSelected(false);
        return;
      }
      if (act === 'vis-zone') {
        zone.visible = zone.visible === false;
        store.emit('visibility');
        return;
      }
      store.activeZoneId = zone.id;
      const firstLine = store.factory.lines.find(l => l.zoneId === zone.id);
      if (firstLine) store.activeLineId = firstLine.id;
      cad2d.focusWorldPoint(zone.x + zone.w * 0.5, zone.y + zone.d * 0.5, Math.max(zone.w, zone.d) * 1.1);
      store.emit('change');
    });
    container.appendChild(zRow);

    // Các Dây chuyền (Lines) bên trong Xưởng này
    const zLines = store.factory.lines.filter(l => l.zoneId === zone.id);
    for (const line of zLines) {
      const lCount = store.factory.parts.filter(p => p.lineId === line.id).length;
      const isLineIso = store.isolateTarget?.kind === 'line' && store.isolateTarget.id === line.id;
      const isActiveLine = store.activeLineId === line.id;

      const lRow = document.createElement('div');
      lRow.className = `tree-node ${isActiveLine ? 'selected' : ''} ${isLineIso ? 'isolated' : ''}`;
      lRow.style.paddingLeft = '20px';
      lRow.innerHTML = `
        <div class="tree-label">
          <span class="color-dot" style="background:${line.color || '#10b981'}; border-radius:50%;"></span>
          <span class="name">${line.name}</span>
          <span class="mono" style="font-size:10.5px; color:var(--text-dim);">(${lCount})</span>
        </div>
        <div class="tree-actions">
          <button class="icon-btn ${isLineIso ? 'solo-on' : ''}" data-act="iso-line" title="Chỉ Show Dây Chuyền này (Isolate)">🎯</button>
          <button class="icon-btn" data-act="vis-line" title="Ẩn / Hiện Chuyền">${line.visible === false ? '🚫' : '👁'}</button>
        </div>
      `;

      lRow.addEventListener('click', (e) => {
        const act = e.target.closest('button')?.dataset.act;
        if (act === 'iso-line') {
          store.setIsolate({ kind: 'line', id: line.id });
          if (store.isolateTarget) scene3d.frameVisibleOrSelected(false);
          return;
        }
        if (act === 'vis-line') {
          line.visible = line.visible === false;
          store.emit('visibility');
          return;
        }
        store.activeZoneId = zone.id;
        store.activeLineId = line.id;
        store.emit('change');
      });
      container.appendChild(lRow);
    }
  }
}

// ==================== RENDER KHO PART & CỤM BLOCK ====================
let activeCatalogCat = 'all';

function renderCatalog() {
  const filterEl = document.getElementById('catalogFilter');
  filterEl.innerHTML = '';
  const cats = [
    CATALOG_CATEGORIES[0],
    { id: 'library', name: `Thư viện mẫu (${store.libraryTemplates?.length || 0})` },
    ...CATALOG_CATEGORIES.slice(1)
  ];
  for (const cat of cats) {
    const chip = document.createElement('button');
    chip.className = `chip ${activeCatalogCat === cat.id ? 'active' : ''}`;
    chip.textContent = cat.name;
    chip.addEventListener('click', () => {
      activeCatalogCat = cat.id;
      renderCatalog();
    });
    filterEl.appendChild(chip);
  }

  const grid = document.getElementById('partCatalogGrid');
  grid.innerHTML = '';
  const list = store.getAllCatalog().filter(
    p => activeCatalogCat === 'all' || p.category === activeCatalogCat
  );

  for (const tpl of list) {
    const card = document.createElement('div');
    const isPlacing = store.activeTool === 'place' && store.placingTemplate?.tplId === tpl.tplId;
    card.className = `part-card ${isPlacing ? 'placing' : ''}`;
    card.dataset.tplId = tpl.tplId;
    card.innerHTML = `
      <div class="part-card-head">
        <span class="color-dot" style="background:${tpl.color}"></span>
        <span class="mono" style="font-size:10px; color:var(--text-dim);">${tpl.hasInOutPorts ? '⇄ PORT' : ''}</span>
      </div>
      <div class="part-card-title">${tpl.name}</div>
      <div class="part-card-dim">${(tpl.l / 1000).toFixed(1)}×${(tpl.w / 1000).toFixed(1)}×${(tpl.h / 1000).toFixed(1)}m</div>
    `;
    card.addEventListener('click', () => {
      setTool('place', tpl);
      showToast(`Đang đặt "${tpl.name}" — Click lên mặt bằng 2D (Phím R để xoay 90°)`);
    });
    grid.appendChild(card);
  }

  // Cụm Block đã lưu
  const asmList = document.getElementById('savedAssembliesList');
  asmList.innerHTML = '';
  const asms = store.factory.assemblies || [];
  if (!asms.length) {
    asmList.innerHTML = `<div style="font-size:11.5px; color:var(--text-dim);">Chưa có Cụm Block nào. Chọn nhiều máy rồi bấm "⊞ Lưu Cụm Block" để tái sử dụng nhanh.</div>`;
  } else {
    for (const asm of asms) {
      const row = document.createElement('div');
      row.className = 'tree-node';
      row.innerHTML = `
        <div class="tree-label">
          <span>⊞</span>
          <span class="name">${asm.name} (${asm.items.length} Part)</span>
        </div>
        <button class="mini-btn">Đặt Cụm</button>
      `;
      row.addEventListener('click', () => {
        setTool('place', { isAssembly: true, ...asm });
        showToast(`Click lên bản vẽ để đặt cụm "${asm.name}"`);
      });
      asmList.appendChild(row);
    }
  }
}

// ==================== RENDER GÓC SHOW 3D (BOOKMARKS TOUR) ====================
function renderBookmarks() {
  const list = document.getElementById('bookmarkList');
  list.innerHTML = '';
  for (const bm of store.factory.bookmarks || []) {
    const row = document.createElement('div');
    const isCurrIso = JSON.stringify(bm.isolateTarget || null) === JSON.stringify(store.isolateTarget || null);
    row.className = `tree-node ${isCurrIso && bm.isolateTarget ? 'isolated' : ''}`;
    row.innerHTML = `
      <div class="tree-label">
        <span>🎥</span>
        <span class="name">${bm.name}</span>
      </div>
      <div class="tree-actions">
        <button class="icon-btn" data-del="${bm.id}" title="Xóa góc này">✕</button>
      </div>
    `;
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')?.dataset.del) {
        store.factory.bookmarks = store.factory.bookmarks.filter(x => x.id !== bm.id);
        renderBookmarks();
        return;
      }
      store.isolateTarget = bm.isolateTarget ? { ...bm.isolateTarget } : null;
      store.emit('visibility');
      scene3d.flyToPoseMm(bm.camPos, bm.camTarget, 480);
    });
    list.appendChild(row);
  }
}

// ==================== RENDER INSPECTOR THÔNG SỐ PART & CAD LAYERS ====================
function syncZoneLineSelects() {
  const fillZones = (sel, val) => {
    sel.innerHTML = store.factory.zones
      .map(z => `<option value="${z.id}">${z.name}</option>`)
      .join('');
    if (val) sel.value = val;
  };
  const fillLines = (sel, val) => {
    sel.innerHTML = store.factory.lines
      .map(l => `<option value="${l.id}">${l.name}</option>`)
      .join('');
    if (val) sel.value = val;
  };

  fillZones(document.getElementById('selActiveZone'), store.activeZoneId);
  fillLines(document.getElementById('selActiveLine'), store.activeLineId);
  fillZones(document.getElementById('inpZone'), null);
  fillLines(document.getElementById('inpLine'), null);

  const laySel = document.getElementById('inpLayer');
  laySel.innerHTML = store.layers.map(l => `<option value="${l.id}">${l.name}</option>`).join('');
}

function renderInspectorAndHud() {
  const selParts = store.getSelectedParts();
  document.getElementById('selectionCount').textContent = `${selParts.length} đã chọn`;
  document.getElementById('btnProjectTitle').textContent = store.factory.meta.name;

  const emptyMsg = document.getElementById('emptySelectionMsg');
  const form = document.getElementById('partInspectorForm');
  const hud = document.getElementById('hud3dCallout');

  syncZoneLineSelects();

  if (selParts.length === 0) {
    emptyMsg.style.display = 'block';
    form.style.display = 'none';
    hud.classList.add('hidden');
    return;
  }

  emptyMsg.style.display = 'none';
  form.style.display = 'flex';
  const p = selParts[0];

  document.getElementById('inspHeaderCode').textContent =
    selParts.length > 1 ? `ĐANG CHỌN ${selParts.length} PART (Sửa đầu tiên: ${p.code})` : `${p.code} • ${p.shape.toUpperCase()}`;

  document.getElementById('inpName').value = p.name || '';
  document.getElementById('inpCode').value = p.code || '';
  document.getElementById('inpColor').value = p.color || '#0ea5e9';
  document.getElementById('inpZone').value = p.zoneId;
  document.getElementById('inpLine').value = p.lineId;
  document.getElementById('inpX').value = Math.round(p.x);
  document.getElementById('inpY').value = Math.round(p.y);
  document.getElementById('inpZ').value = Math.round(p.z || 0);
  document.getElementById('inpL').value = Math.round(p.l);
  document.getElementById('inpW').value = Math.round(p.w);
  document.getElementById('inpH').value = Math.round(p.h);
  document.getElementById('inpRot').value = Math.round(p.rotDeg || 0);
  document.getElementById('inpLayer').value = p.layer;
  document.getElementById('inpWorkers').value = p.workers ?? 0;
  document.getElementById('inpCycle').value = p.cycle ?? 0;
  document.getElementById('inpPower').value = p.power ?? 0;
  document.getElementById('inpNote').value = p.note || '';

  // Thẻ thông số nổi trực tiếp trên khung 3D
  const lineObj = store.factory.lines.find(l => l.id === p.lineId);
  hud.classList.remove('hidden');
  hud.innerHTML = `
    <div style="font-weight:600; color:var(--accent-cad); margin-bottom:2px;">${p.code} — ${p.name}</div>
    <div class="mono" style="font-size:11px; color:var(--text-muted);">
      KT: ${p.l}×${p.w}×${p.h} mm • Tọa độ: (${(p.x / 1000).toFixed(1)}m, ${(p.y / 1000).toFixed(1)}m)<br/>
      ${lineObj ? lineObj.name : ''} • CN: ${p.workers || 0} người • Cycle: ${p.cycle || 0}s • ${p.power || 0} kW
      ${p.note ? `<br/>Ghi chú: ${p.note}` : ''}
    </div>
  `;
}

function renderLayersAndStats() {
  const list = document.getElementById('layerList');
  list.innerHTML = '';
  for (const lay of store.layers) {
    const row = document.createElement('div');
    row.className = 'layer-row';
    row.innerHTML = `
      <div class="layer-left">
        <span class="color-dot" style="background:${lay.color}"></span>
        <span>${lay.name}</span>
      </div>
      <input type="checkbox" ${lay.visible ? 'checked' : ''} style="cursor:pointer;" />
    `;
    row.querySelector('input').addEventListener('change', (e) => {
      lay.visible = e.target.checked;
      store.emit('visibility');
    });
    list.appendChild(row);
  }

  // Thống kê kỹ thuật tức thì cho đúng khu vực đang được Show ('full')
  const shown = store.factory.parts.filter(p => store.getPartDisplayState(p) === 'full');
  const totalConvMm = shown.filter(p => p.shape === 'conveyor').reduce((s, p) => s + p.l, 0);
  const totalMachines = shown.filter(p => p.shape !== 'conveyor' && p.shape !== 'column').length;
  const totalWorkers = shown.reduce((s, p) => s + (Number(p.workers) || 0), 0);
  const totalKw = shown.reduce((s, p) => s + (Number(p.power) || 0), 0);
  const maxCycle = shown.reduce((m, p) => Math.max(m, Number(p.cycle) || 0), 0);
  const uph = maxCycle > 0 ? Math.round(3600 / maxCycle) : 0;

  document.getElementById('factoryStatsBox').innerHTML = `
    Phạm vi: ${describeIsolateTarget(store) || 'Toàn bộ Nhà máy'}<br/>
    • Thiết bị &amp; Trạm đang Show: <strong>${totalMachines}</strong> cụm<br/>
    • Tổng chiều dài Băng tải: <strong>${(totalConvMm / 1000).toFixed(1)} m</strong><br/>
    • Tổng nhân lực đứng chuyền: <strong>${totalWorkers} CN</strong><br/>
    • Tổng phụ tải điện ước tính: <strong>${totalKw.toFixed(1)} kW</strong><br/>
    • Takt/Bottleneck: <strong>${maxCycle}s</strong> ${uph ? `(~${uph} SP/giờ)` : ''}
  `;
}

// ==================== KẾT NỐI SỰ KIỆN GIAO DIỆN & PHÍM TẮT ====================
function bindStudioUI() {
  // Chuyển Tab cột trái & cột phải
  document.querySelectorAll('[data-ltab]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-ltab]').forEach(b => b.classList.toggle('active', b === btn));
      ['tree', 'catalog', 'tour'].forEach(id => {
        document.getElementById(`ltab-${id}`).classList.toggle('hidden', id !== btn.dataset.ltab);
      });
    });
  });

  document.querySelectorAll('[data-rtab]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-rtab]').forEach(b => b.classList.toggle('active', b === btn));
      ['inspector', 'layers'].forEach(id => {
        document.getElementById(`rtab-${id}`).classList.toggle('hidden', id !== btn.dataset.rtab);
      });
    });
  });

  // Chọn công cụ trên thanh Ribbon
  document.querySelectorAll('#toolRibbon .btn[data-tool]').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  // Đổi bố cục màn hình: 2D CAD | 2D + 3D | 3D Khổng lồ
  const setLayoutMode = (layout) => {
    document.getElementById('viewportStage').dataset.layout = layout;
    document.querySelectorAll('#layoutSwitch button').forEach(b => {
      b.classList.toggle('active', b.dataset.layout === layout);
    });
    setTimeout(() => {
      cad2d.resize();
      scene3d.resize();
    }, 20);
  };
  document.querySelectorAll('#layoutSwitch button').forEach(btn => {
    btn.addEventListener('click', () => setLayoutMode(btn.dataset.layout));
  });

  // Bật / Tắt chế độ X-Ray Ghost vs Ẩn hoàn toàn khi Isolate
  const btnXray = document.getElementById('btnXrayMode');
  btnXray.addEventListener('click', () => {
    store.xrayMode = !store.xrayMode;
    btnXray.classList.toggle('active', store.xrayMode);
    store.emit('visibility');
    showToast(store.xrayMode
      ? 'Chế độ X-Ray: Khu vực xung quanh mờ thành kính trong suốt khi Isolate'
      : 'Chế độ Solo: Ẩn hoàn toàn mọi phần xung quanh khi Isolate');
  });

  // Bật / Tắt chế độ Siêu mượt i5
  const btnEco = document.getElementById('btnPerfEco');
  btnEco.classList.toggle('active', store.ecoMode);
  btnEco.addEventListener('click', () => {
    store.ecoMode = !store.ecoMode;
    btnEco.classList.toggle('active', store.ecoMode);
    cad2d.resize();
    scene3d.resize();
    showToast(store.ecoMode ? 'Đã bật Chế độ Siêu Mượt cho CPU i5' : 'Đã bật Chế độ Độ phân giải tối đa');
  });

  // Đổi Theme Tối / Sáng
  document.getElementById('btnThemeToggle').addEventListener('click', () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
    cad2d.requestDraw();
    scene3d.rebuildScene();
  });

  // Undo / Redo
  document.getElementById('btnUndo').addEventListener('click', () => {
    if (store.undo()) showToast('Đã hoàn tác (Undo)');
  });
  document.getElementById('btnRedo').addEventListener('click', () => {
    if (store.redo()) showToast('Đã làm lại (Redo)');
  });

  // Bỏ Isolate hiện toàn bộ
  document.getElementById('btnClearIsolate').addEventListener('click', () => {
    store.setIsolate(null);
    scene3d.frameVisibleOrSelected(false);
  });

  // Thêm Xưởng mới / Thêm Chuyền mới / Đổi tên Nhà máy
  document.getElementById('btnProjectTitle').addEventListener('click', () => {
    const name = prompt('Nhập tên Nhà máy / Dự án Layout:', store.factory.meta.name);
    if (name && name.trim()) {
      store.factory.meta.name = name.trim();
      store.emit('change');
    }
  });

  document.getElementById('btnAddZone').addEventListener('click', () => {
    const name = prompt('Tên Khu Xưởng mới (VD: Xưởng D - Sơn Tĩnh Điện):', `Xưởng Mới ${store.factory.zones.length + 1}`);
    if (!name) return;
    const wMm = (parseFloat(prompt('Chiều dài Xưởng (mét):', '48')) || 48) * 1000;
    const dMm = (parseFloat(prompt('Chiều rộng Xưởng (mét):', '24')) || 24) * 1000;
    const maxY = store.factory.zones.reduce((m, z) => Math.max(m, z.y + z.d), 0);

    store.snapshot();
    const id = uid('zone');
    store.factory.zones.push({
      id, name, x: 0, y: maxY + 4000, w: wMm, d: dMm, color: '#14b8a6', visible: true
    });
    store.factory.meta.width = Math.max(store.factory.meta.width, wMm);
    store.factory.meta.depth = Math.max(store.factory.meta.depth, maxY + 4000 + dMm);
    store.activeZoneId = id;
    store.emit('geometry');
    showToast(`Đã tạo "${name}"!`);
  });

  document.getElementById('btnAddLine').addEventListener('click', () => {
    const name = prompt('Tên Dây chuyền mới (VD: Chuyền 04 - Lắp Ráp 100m):', `Chuyền 0${store.factory.lines.length + 1}`);
    if (!name) return;
    const id = uid('line');
    store.factory.lines.push({
      id,
      zoneId: store.activeZoneId,
      name,
      color: '#38bdf8',
      visible: true
    });
    store.activeLineId = id;
    store.emit('change');
    showToast(`Đã thêm "${name}"!`);
  });

  // Tải dự án mẫu / Mặt bằng trắng
  document.getElementById('btnLoadMegaSample').addEventListener('click', () => {
    if (confirm('Nạp lại mô hình mẫu "Nhà Máy 3 Xưởng & Chuyền 96m"?')) {
      store.resetMegaSample();
      cad2d.fitAll();
      scene3d.frameVisibleOrSelected(false);
      showToast('Đã nạp Nhà máy mẫu 3 Xưởng & Chuyền 96m');
    }
  });
  document.getElementById('btnNewBlankFactory').addEventListener('click', () => {
    if (confirm('Tạo mặt bằng nhà máy trắng mới để bắt đầu tự vẽ từ đầu?')) {
      store.resetBlankFactory();
      cad2d.fitAll();
      scene3d.frameVisibleOrSelected(false);
      showToast('Đã tạo mặt bằng trắng mới');
    }
  });

  // Góc nhìn nhanh 2D & 3D
  document.getElementById('btnFit2D').addEventListener('click', () => cad2d.fitAll());
  document.getElementById('btnViewTop3D').addEventListener('click', () => scene3d.frameVisibleOrSelected(false, true));
  document.getElementById('btnViewIso3D').addEventListener('click', () => scene3d.frameVisibleOrSelected(false, false));
  document.getElementById('btnFocusSel3D').addEventListener('click', () => {
    if (store.selectedIds.size > 0) scene3d.frameVisibleOrSelected(true, false);
    else showToast('Hãy chọn 1 thiết bị trước để bay tới cận cảnh');
  });

  // Lưu Góc Show 3D mới
  document.getElementById('btnSaveBookmark').addEventListener('click', () => {
    const def = describeIsolateTarget(store) || `Góc Show #${(store.factory.bookmarks?.length || 0) + 1}`;
    const name = prompt('Đặt tên cho Góc trình chiếu 3D này:', def);
    if (!name) return;
    createBookmarkFromCurrentView(store, scene3d, name);
    renderBookmarks();
    showToast(`Đã lưu kịch bản góc nhìn "${name}"`);
  });

  // Active Zone / Line khi chưa chọn Part
  document.getElementById('selActiveZone').addEventListener('change', (e) => {
    store.activeZoneId = e.target.value;
    renderFactoryTree();
  });
  document.getElementById('selActiveLine').addEventListener('change', (e) => {
    store.activeLineId = e.target.value;
    renderFactoryTree();
  });

  // Inspector chỉnh sửa trực tiếp thuộc tính của Part
  const bindInput = (id, mapper) => {
    document.getElementById(id).addEventListener('change', (e) => {
      const sel = store.getSelectedParts();
      if (!sel.length) return;
      store.snapshot();
      const patch = mapper(e.target.value);
      for (const p of sel) Object.assign(p, patch);
      store.emit('geometry');
    });
  };
  bindInput('inpName', v => ({ name: v }));
  bindInput('inpCode', v => ({ code: v }));
  bindInput('inpColor', v => ({ color: v }));
  bindInput('inpZone', v => ({ zoneId: v }));
  bindInput('inpLine', v => ({ lineId: v }));
  bindInput('inpX', v => ({ x: Number(v) || 0 }));
  bindInput('inpY', v => ({ y: Number(v) || 0 }));
  bindInput('inpZ', v => ({ z: Number(v) || 0 }));
  bindInput('inpL', v => ({ l: Math.max(100, Number(v) || 1000) }));
  bindInput('inpW', v => ({ w: Math.max(100, Number(v) || 1000) }));
  bindInput('inpH', v => ({ h: Math.max(100, Number(v) || 1000) }));
  bindInput('inpRot', v => ({ rotDeg: Number(v) || 0 }));
  bindInput('inpLayer', v => ({ layer: v }));
  bindInput('inpWorkers', v => ({ workers: Math.max(0, Number(v) || 0) }));
  bindInput('inpCycle', v => ({ cycle: Math.max(0, Number(v) || 0) }));
  bindInput('inpPower', v => ({ power: Math.max(0, Number(v) || 0) }));
  bindInput('inpNote', v => ({ note: v }));

  document.getElementById('btnRotate90').addEventListener('click', () => {
    const sel = store.getSelectedParts();
    if (!sel.length) return;
    store.snapshot();
    for (const p of sel) p.rotDeg = ((p.rotDeg || 0) + 90) % 360;
    store.emit('geometry');
  });
  document.getElementById('btnDuplicatePart').addEventListener('click', () => {
    if (store.duplicateSelected().length) showToast('Đã nhân bản thiết bị');
  });
  document.getElementById('btnDeletePart').addEventListener('click', () => {
    const n = store.deleteSelected();
    if (n) showToast(`Đã xóa ${n} đối tượng`);
  });

  document.getElementById('btnAllLayersOn').addEventListener('click', () => {
    store.layers.forEach(l => { l.visible = true; });
    store.emit('visibility');
  });

  // Bật / Tắt các chế độ Bắt điểm ở thanh Status Bar
  const togglePill = (id, prop) => {
    const el = document.getElementById(id);
    el.addEventListener('click', () => {
      store[prop] = !store[prop];
      el.classList.toggle('on', store[prop]);
    });
  };
  togglePill('pillGrid', 'snapGrid');
  togglePill('pillOrtho', 'snapOrtho');
  togglePill('pillPortSnap', 'snapPort');

  // ==================== CÁC HỘP THOẠI MODAL ====================
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close).classList.add('hidden');
    });
  });

  // 1. Tự tạo Part mới
  document.getElementById('btnOpenPartBuilder').addEventListener('click', () => {
    document.getElementById('modalPartBuilder').classList.remove('hidden');
  });
  document.getElementById('btnCreateCustomPart').addEventListener('click', () => {
    const name = document.getElementById('cpName').value.trim() || 'Thiết bị Tùy chỉnh';
    const shape = document.getElementById('cpShape').value;
    const color = document.getElementById('cpColor').value;
    const l = Math.max(200, Number(document.getElementById('cpL').value) || 2000);
    const w = Math.max(200, Number(document.getElementById('cpW').value) || 1200);
    const h = Math.max(200, Number(document.getElementById('cpH').value) || 1800);
    const hasInOutPorts = document.getElementById('cpPorts').value === 'inout';

    const layerMap = {
      conveyor: '3_CONVEYOR',
      workstation: '5_WORKSTATION',
      rack: '6_STORAGE'
    };
    const tpl = {
      tplId: uid('custom-tpl'),
      category: shape === 'conveyor' ? 'conveyor' : (shape === 'workstation' ? 'station' : 'machine'),
      shape,
      name,
      codePrefix: 'CUS',
      layer: layerMap[shape] || '4_MACHINE',
      color,
      l, w, h,
      hasInOutPorts,
      workers: shape === 'workstation' ? 1 : 0,
      cycle: 15,
      power: 2.0
    };
    store.factory.customCatalog = store.factory.customCatalog || [];
    store.factory.customCatalog.push(tpl);
    document.getElementById('modalPartBuilder').classList.add('hidden');
    renderCatalog();
    setTool('place', tpl);
    showToast(`Đã lưu "${name}" vào Kho Part — Click lên bản vẽ để đặt!`);
  });

  // 2. Rải dãy trạm dọc chuyền 100m (Linear Array)
  document.getElementById('btnArrayClone').addEventListener('click', () => {
    if (!store.selectedIds.size) {
      showToast('Hãy chọn ít nhất 1 trạm / máy trên bản vẽ trước khi Rải chuyền!');
      return;
    }
    document.getElementById('modalArrayClone').classList.remove('hidden');
  });
  document.getElementById('btnApplyArray').addEventListener('click', () => {
    const count = Math.min(120, Math.max(1, Number(document.getElementById('arrCount').value) || 5));
    const dir = document.getElementById('arrDir').value;
    const step = Math.max(200, Number(document.getElementById('arrStep').value) || 3000);
    const created = store.linearArraySelected(count, dir, step);
    document.getElementById('modalArrayClone').classList.add('hidden');
    showToast(`Đã rải thêm ${created} thiết bị dọc chuyền!`);
  });

  // 3. Lưu Cụm Block mẫu
  document.getElementById('btnGroupBlock').addEventListener('click', () => {
    if (!store.selectedIds.size) {
      showToast('Hãy quét chọn các Part muốn gom thành Cụm Block trước!');
      return;
    }
    const name = prompt('Đặt tên cho Cụm Block mẫu (VD: Cụm Trạm Hàn + Bàn QC):', 'Cụm Trạm Mẫu #1');
    if (!name) return;
    store.saveSelectionAsAssembly(name);
    // Chuyển qua tab Kho Part để thấy ngay Cụm Block vừa lưu
    document.querySelector('[data-ltab="catalog"]').click();
    showToast(`Đã lưu Cụm Block "${name}" vào Kho Part!`);
  });

  // 4. Mở Modal Ảnh / Video mặt sàn
  document.getElementById('btnFloorDewarp').addEventListener('click', () => floorDewarp.open());

  // 5. Lưu / Mở file dự án .factory.json
  document.getElementById('btnSaveJson').addEventListener('click', () => {
    const choice = confirm('Bấm OK để TẢI VỀ file dự án (.factory.json).\nBấm Cancel để MỞ một file dự án từ máy tính.');
    if (choice) {
      exportProjectJson(store);
      showToast('Đã tải file dự án .factory.json');
    } else {
      document.getElementById('inpOpenJson').click();
    }
  });
  document.getElementById('inpOpenJson').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseAndValidateProjectJson(String(reader.result || ''));
      if (!parsed.ok || !parsed.project) {
        showToast(parsed.error || t('proj_invalid_json'), true);
        return;
      }
      store.loadProject(parsed.project);
      cad2d.fitAll();
      scene3d.frameVisibleOrSelected(false);
      showToast(`${t('proj_loaded_json')}: "${parsed.project.meta?.name || file.name}"`);
    };
    reader.readAsText(file);
  });

  // 6. Xuất AutoCAD .DXF / Mô hình 3D / Ảnh PNG
  document.getElementById('btnExportModal').addEventListener('click', () => {
    document.getElementById('modalExport').classList.remove('hidden');
  });
  document.getElementById('btnDoExportDXF').addEventListener('click', () => {
    const scope = document.getElementById('expScope').value;
    exportAutoCadDxf(store, scope);
    document.getElementById('modalExport').classList.add('hidden');
    showToast('Đã xuất file AutoCAD .DXF tỷ lệ 1:1 (mm)!');
  });
  document.getElementById('btnDoExportOBJ').addEventListener('click', async () => {
    const ext = await exportModel3D(store, scene3d);
    document.getElementById('modalExport').classList.add('hidden');
    showToast(`Đã xuất file Mô hình 3D (.${ext.toUpperCase()})!`);
  });
  document.getElementById('btnDoScreenshot3D').addEventListener('click', () => {
    exportScreenshotPng(store, scene3d);
    document.getElementById('modalExport').classList.add('hidden');
    showToast('Đã lưu ảnh phối cảnh 3D (.PNG)!');
  });

  // Phím tắt bàn phím chuẩn phần mềm CAD
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (store.undo()) showToast('Hoàn tác (Undo)');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      if (store.redo()) showToast('Làm lại (Redo)');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (store.duplicateSelected().length) showToast('Đã nhân bản Part');
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'delete' || k === 'backspace') {
      const n = store.deleteSelected();
      if (n) showToast(`Đã xóa ${n} đối tượng`);
    } else if (k === 'v') setTool('select');
    else if (k === 'c') setTool('conveyor');
    else if (k === 'w') setTool('wall');
    else if (k === 'a') setTool('walkway');
    else if (k === 'm') setTool('measure');
    else if (k === 'f') { cad2d.fitAll(); scene3d.frameVisibleOrSelected(false); }
    else if (k === 'r' && store.activeTool === 'select' && store.selectedIds.size) {
      document.getElementById('btnRotate90').click();
    } else if (k === '1') setLayoutMode('2d');
    else if (k === '2') setLayoutMode('split');
    else if (k === '3') setLayoutMode('3d');
  });

  window.addEventListener('resize', () => {
    cad2d.resize();
    scene3d.resize();
  });
}

// ==================== KHỞI CHẠY ỨNG DỤNG ====================
store.subscribe(() => {
  renderFactoryTree();
  renderCatalog();
  renderBookmarks();
  renderInspectorAndHud();
  renderLayersAndStats();
});

bindStudioUI();
renderFactoryTree();
renderCatalog();
renderBookmarks();
renderInspectorAndHud();
renderLayersAndStats();
loadLibrary(store);

setTimeout(() => {
  cad2d.resize();
  cad2d.fitAll();
  scene3d.resize();
}, 60);
