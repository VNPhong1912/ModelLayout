// ==========================================================================
// Trình vẽ Lưu trình Flowchart Kéo-Thả Kép:
// 1. Lưu trình OP (Sản phẩm qua các trạm Input -> A1..An -> Test Đúng/Sai -> Output)
// 2. Lưu trình Flow Xe (Điều kiện PX đầy/cạn -> Tập kết C -> Chặng tiếp xxxx -> HOME)
// ==========================================================================

import {
  createDefaultRouting,
  ensureRoutingGraph,
  ensureLineRoutings,
  buildLineZonesIndex,
  buildInputStreamsIndex,
  isElevatorPart,
  isOpPartContract,
  isFlexibleMachinePart,
  splitLabelList,
  normalizeLabelKey,
  DEFAULT_LINE_KEY
} from '../core/assetContract.js';
import { createDefaultVehicleRouting, ensureVehicleRoutingGraph, matchesFlowLabelPattern } from '../sim/vehicleFlow.js';
import { createDefaultCrowdRouting, ensureCrowdRoutingGraph, matchesPinPattern } from '../sim/crowdFlow.js';
import { uid } from '../core/schema.js';
import { t, formatLineLabel, localizeFlowTitle, getLocalizedAssetName, localizeLevelName } from '../core/i18n.js';
import { iconSvg } from './icons.js';

const SWATCHES = ['#06b6d4', '#22c55e', '#38bdf8', '#a855f7', '#f59e0b', '#10b981', '#f43f5e', '#eab308'];

const ESC_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);
}

function numOr(v, fallback = 0) {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function safeColor(raw, fallback = '#22c55e') {
  const s = String(raw ?? '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s+-]+\)$/.test(s)) return s;
  if (/^[a-zA-Z]{3,24}$/.test(s)) return s;
  return fallback;
}

function nodeDimensions(nd) {
  if (nd.type === 'decision') {
    return nd.shape === 'triangle' ? { w: 146, h: 112 } : { w: 148, h: 98 };
  }
  if (nd.type === 'veh_actor' || nd.type === 'crowd_actor' || nd.type === 'veh_elevator') return { w: 168, h: 76 };
  if (nd.type === 'veh_trigger' || nd.type === 'veh_dropoff' || nd.type === 'veh_return' || nd.type === 'crowd_pin' || nd.type === 'crowd_return') {
    return { w: 164, h: 76 };
  }
  if (nd.type === 'input' || nd.type === 'output') return { w: 136, h: 64 };
  return { w: 150, h: 72 };
}

function getPortXY(nd, port = 'right') {
  const { w, h } = nodeDimensions(nd);
  const nx = numOr(nd.x, 0);
  const ny = numOr(nd.y, 0);
  if (port === 'top') return { x: nx + w * 0.5, y: ny, dirX: 0, dirY: -1 };
  if (port === 'bottom') return { x: nx + w * 0.5, y: ny + h, dirX: 0, dirY: 1 };
  if (port === 'left') return { x: nx, y: ny + h * 0.5, dirX: -1, dirY: 0 };
  return { x: nx + w, y: ny + h * 0.5, dirX: 1, dirY: 0 };
}

function nearestPort(nd, px, py) {
  const ports = ['top', 'right', 'bottom', 'left'];
  let best = 'left';
  let bestD = Infinity;
  for (const p of ports) {
    const pt = getPortXY(nd, p);
    const d = Math.hypot(pt.x - px, pt.y - py);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

function bezierPath(a, b) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.max(38, Math.min(130, dist * 0.45));
  const c1x = a.x + (a.dirX ?? 1) * k;
  const c1y = a.y + (a.dirY ?? 0) * k;
  const c2x = b.x + (b.dirX ?? -1) * k;
  const c2y = b.y + (b.dirY ?? 0) * k;
  return {
    d: `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
    midX: 0.125 * a.x + 0.375 * c1x + 0.375 * c2x + 0.125 * b.x,
    midY: 0.125 * a.y + 0.375 * c1y + 0.375 * c2y + 0.125 * b.y
  };
}

export class FlowchartRoutingEditor {
  constructor(boardEl, store, onCommit) {
    this.boardEl = boardEl;
    this.store = store;
    this.onCommit = onCommit;

    this.flowMode = 'op'; // 'op' | 'vehicle'
    this.activeLineKey = null;
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.pan = { x: 24, y: 28 };
    this.zoom = 1;
    this._drag = null;
    this._built = false;
  }

  _getAvailableLineTabs() {
    const fac = this.store.factory;
    const map = ensureLineRoutings(fac);
    const streamIdx = buildInputStreamsIndex(fac.parts || [], fac.floorMarkings || []);
    const tabs = [];
    const seen = new Set();

    for (const st of streamIdx.streams) {
      if (map[st.streamKey]) {
        tabs.push({
          key: st.streamKey,
          label: st.label || formatLineLabel(st.lineCode, st.isAutoUnnamed, st.streamCode || '')
        });
        seen.add(st.streamKey);
      }
    }
    for (const [lk, rt] of Object.entries(map)) {
      if (seen.has(lk)) continue;
      const lbl = lk === DEFAULT_LINE_KEY
        ? (tabs.length ? t('outside_marking') : t('common_line'))
        : (rt?.lineCode ? formatLineLabel(rt.lineCode, false, rt.streamCode || '') : (rt?.streamLabel || lk));
      tabs.push({ key: lk, label: lbl });
      seen.add(lk);
    }
    if (!tabs.length) {
      tabs.push({ key: DEFAULT_LINE_KEY, label: t('common_line') });
    }
    return tabs;
  }

  setMode(mode, lineKey = null) {
    const next = mode === 'vehicle' ? 'vehicle' : (mode === 'crowd' ? 'crowd' : 'op');
    const nextLine = lineKey || this.activeLineKey;
    const changed = this.flowMode !== next || (next === 'op' && lineKey && this.activeLineKey !== lineKey);
    this.flowMode = next;
    if (next === 'op' && nextLine) {
      this.activeLineKey = nextLine;
    }
    if (changed) {
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      this.pan = { x: 24, y: 28 };
      this.zoom = 1;
      this._userZoomed = false;
    }
    this.render();
  }

  _markManualEdit(rt) {
    if (!rt || typeof rt !== 'object') return;
    rt.autoSync = false;
    if (this.flowMode === 'op' && this.store?.factory) {
      const map = this.store.factory.lineRoutings || {};
      if (this.store.factory.routing && Object.keys(map).length <= 1) {
        this.store.factory.routing.autoSync = false;
      }
    }
  }

  _buildFloorBadgeContext() {
    const fac = this.store?.factory || {};
    const sortedLevels = [...(fac.levels?.length ? fac.levels : [{ id: 'lv-1', elevation: 0 }])].sort(
      (a, b) => (a.elevation || 0) - (b.elevation || 0)
    );
    const levelIdxById = new Map(sortedLevels.map((lv, idx) => [lv.id, idx + 1]));
    const parts = (fac.parts || []).filter(p => p && p.id !== '__ghost__' && p.lineId !== 'line-struct');
    const markings = fac.floorMarkings || [];
    const partsById = new Map(parts.map(p => [p.id, p]));
    const markingsById = new Map(markings.map(m => [m.id, m]));
    const streamIdx = buildInputStreamsIndex(parts, markings);
    const lineIdx = buildLineZonesIndex(markings, parts);
    return { sortedLevels, levelIdxById, parts, markings, partsById, markingsById, streamIdx, lineIdx };
  }

  _resolveNodeFloorTags(nd, ctx) {
    if (!nd || !ctx) return [];
    const idxSet = new Set();
    const addLv = (lvId) => {
      const fallbackId = ctx.sortedLevels[0]?.id || 'lv-1';
      const idx = ctx.levelIdxById.get(lvId || fallbackId);
      if (idx) idxSet.add(idx);
    };

    if (nd.type === 'crowd_actor' || nd.type === 'crowd_pin') {
      const linked = nd.partId ? ctx.partsById.get(nd.partId) : null;
      if (linked) {
        addLv(linked.levelId);
      } else if (nd.type === 'crowd_actor') {
        const code = String(nd.crowdCode || 'G1').trim();
        for (const p of ctx.parts) {
          if (p.crowdCode && normalizeLabelKey(p.crowdCode) === normalizeLabelKey(code)) addLv(p.levelId);
        }
        if (!idxSet.size && nd.levelId) addLv(nd.levelId);
      } else {
        const pat = String(nd.pinCode || 'M1').trim();
        for (const p of ctx.parts) {
          if ((p.pinCode || p.assetId === 'LGC_WAYPOINT_PIN_01' || p.shape === 'waypoint_pin') &&
              matchesPinPattern(pat, p.pinCode || p.flowLabel || '')) {
            addLv(p.levelId);
          }
        }
        if (!idxSet.size && nd.levelId) addLv(nd.levelId);
      }
    } else if (nd.type === 'veh_actor') {
      const linked = nd.partId ? ctx.partsById.get(nd.partId) : null;
      if (linked) {
        addLv(linked.levelId);
      } else {
        const pat = String(nd.vehLabels || 'VX').trim();
        for (const p of ctx.parts) {
          const aid = String(p.assetId || '');
          if (aid.startsWith('VEH_') || p.vehMode || p.traits?.locomotion) {
            const lbl = String(p.flowLabel || p.code || '').trim();
            if (normalizeLabelKey(pat) === 'VX' || (lbl && matchesFlowLabelPattern(pat, lbl))) {
              addLv(p.levelId);
            }
          }
        }
      }
    } else if (nd.type === 'veh_trigger') {
      const linked = nd.partId ? ctx.partsById.get(nd.partId) : null;
      if (linked) {
        addLv(linked.levelId);
      } else {
        const pat = String(nd.targetPattern || 'PX').trim();
        for (const p of ctx.parts) {
          const lbl = String(p.flowLabel || p.code || '').trim();
          if (lbl && matchesFlowLabelPattern(pat, lbl)) addLv(p.levelId);
        }
      }
    } else if (nd.type === 'veh_dropoff') {
      const linkedMark = nd.markingId ? ctx.markingsById.get(nd.markingId) : null;
      if (linkedMark) {
        addLv(linkedMark.levelId);
      } else {
        const pat = String(nd.targetPattern || 'C').trim();
        for (const m of ctx.markings) {
          const lbl = m.label || m.name || '';
          if (lbl && matchesFlowLabelPattern(pat, lbl)) addLv(m.levelId);
        }
        if (!idxSet.size) {
          for (const p of ctx.parts) {
            if (p.flowLabel && matchesFlowLabelPattern(pat, p.flowLabel)) addLv(p.levelId);
          }
        }
      }
    } else if (nd.type === 'input' || nd.type === 'process' || nd.type === 'decision' || nd.type === 'output') {
      const activeLk = this.activeLineKey || DEFAULT_LINE_KEY;
      const inActiveStream = (p) => {
        if (!activeLk || activeLk === DEFAULT_LINE_KEY) return true;
        const stInfo = ctx.streamIdx?.resolvePartStream ? ctx.streamIdx.resolvePartStream(p) : null;
        if (stInfo?.streamKey && stInfo.streamKey === activeLk) return true;
        const lInfo = ctx.lineIdx?.resolvePartLine ? ctx.lineIdx.resolvePartLine(p) : null;
        return Boolean(lInfo?.lineKey && (lInfo.lineKey === activeLk || activeLk.startsWith(`${lInfo.lineKey}::`)));
      };

      const scanParts = (strictStream) => {
        const codeKeys = new Set(splitLabelList(nd.opLabels || '').map(normalizeLabelKey).filter(Boolean));
        for (const p of ctx.parts) {
          if (strictStream && !inActiveStream(p)) continue;
          if (isOpPartContract(p)) {
            const role = p.opRole || 'station';
            if (nd.type === 'input') {
              if (role === 'input') addLv(p.levelId);
              continue;
            }
            if (nd.type === 'output') {
              if (role === 'output') {
                const isNgNode = normalizeLabelKey(nd.opLabels) === 'NG';
                const isNgOp = normalizeLabelKey(p.stationCode) === 'NG';
                if (isNgNode === isNgOp) addLv(p.levelId);
              }
              continue;
            }
            if (role !== 'input' && role !== 'output' && role !== 'packing') {
              const pCodes = splitLabelList(p.stationCode || '').map(normalizeLabelKey).filter(Boolean);
              if (pCodes.some(c => codeKeys.has(c))) addLv(p.levelId);
            }
          } else if ((nd.type === 'process' || nd.type === 'decision') && isFlexibleMachinePart(p)) {
            const mCodes = splitLabelList(p.testCode || p.stationCode || '').map(normalizeLabelKey).filter(Boolean);
            if (mCodes.some(c => codeKeys.has(c))) addLv(p.levelId);
          }
        }
      };

      scanParts(true);
      if (!idxSet.size) scanParts(false);
    }

    return Array.from(idxSet).sort((a, b) => a - b).map(idx => `T${idx}`);
  }

  _formatFloorBadgeHtml(tags) {
    if (!tags || !tags.length) return '';
    return `<span class="fc-floor-badge" style="display:inline-flex;align-items:center;margin-left:5px;padding:0 5px;border-radius:999px;font-size:9px;font-weight:700;line-height:14px;background:rgba(56,189,248,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.38);vertical-align:middle;">${esc(tags.join('·'))}</span>`;
  }

  _graph() {
    if (this.flowMode === 'crowd') {
      const cr = ensureCrowdRoutingGraph(this.store.factory.crowdRouting);
      this.store.factory.crowdRouting = cr;
      return cr;
    }
    if (this.flowMode === 'vehicle') {
      const vr = ensureVehicleRoutingGraph(this.store.factory.vehicleRouting);
      this.store.factory.vehicleRouting = vr;
      return vr;
    }
    const map = ensureLineRoutings(this.store.factory);
    const tabs = this._getAvailableLineTabs();
    if (!this.activeLineKey || !map[this.activeLineKey]) {
      this.activeLineKey = tabs[0]?.key || Object.keys(map)[0] || DEFAULT_LINE_KEY;
    }
    if (!map[this.activeLineKey]) {
      map[this.activeLineKey] = createDefaultRouting();
      map[this.activeLineKey].lineKey = this.activeLineKey;
    }
    return map[this.activeLineKey];
  }

  _buildShell() {
    if (this._built || !this.boardEl) return;
    this._built = true;
    this.boardEl.innerHTML = `
      <div class="fc-header">
        <div class="fc-title-wrap">
          <div class="acc-title">
            ${iconSvg('workflow')}
            <span id="lblFcTitle">${esc(t('fc_title'))}</span>
            <div class="fc-mode-tabs" id="fcModeTabs">
              <button type="button" data-fc-mode="op" class="active">OP</button>
              <button type="button" data-fc-mode="vehicle">${esc(t('fc_veh_tab'))}</button>
            </div>
            <span id="lblFcSyncMode" class="fc-sync-badge auto">${esc(t('fc_auto'))}</span>
          </div>
          <div class="acc-sub hidden" id="lblFcSubtitle"></div>
        </div>
        <div class="fc-toolbar">
          <label class="fc-init-chip" id="fcOpInitWrap">
            <span>Input:</span>
            <input type="text" id="inpRoutingInit" maxlength="24" value="A0" />
          </label>
          <button type="button" class="fc-btn accent hidden" id="btnFcPlacePin">${iconSvg('plus', 'ico sm')} <span id="lblFcPlacePin">${esc(t('rt_add_pin'))}</span></button>
          <button type="button" class="fc-btn accent" id="btnFcSyncFromOps">${iconSvg('refresh', 'ico sm')} ${esc(t('fc_sync_op'))}</button>
          <button type="button" class="fc-btn" id="btnFcAutoLayout">${iconSvg('alignCenter', 'ico sm')} ${esc(t('fc_auto_layout'))}</button>
          <button type="button" class="fc-btn" id="btnResetRouting">${iconSvg('reset', 'ico sm')} ${esc(t('fc_reset'))}</button>
          <button type="button" class="round-btn sm" id="btnCloseRoutingBoard" title="Esc">${iconSvg('x')}</button>
        </div>
      </div>

      <div class="fc-body">
        <aside id="fcPalette" class="fc-palette">
          <div class="fc-palette-head">
            <span id="lblFcPaletteHead">${esc(t('fc_blocks'))}</span>
            <button type="button" id="btnFcTogglePalette" class="fc-pal-toggle">${iconSvg('chevronUp', 'ico sm')}</button>
          </div>
          <div class="fc-palette-list" id="fcPaletteList"></div>
        </aside>

        <div id="fcViewport" class="fc-viewport">
          <div id="fcStage" class="fc-stage">
            <svg id="fcEdgesSvg" class="fc-edges-svg" width="2200" height="1200">
              <defs>
                <marker id="fcArrowOk" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#38bdf8"></path>
                </marker>
                <marker id="fcArrowPass" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#10b981"></path>
                </marker>
                <marker id="fcArrowNg" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#f43f5e"></path>
                </marker>
              </defs>
              <g id="fcEdgesGroup"></g>
              <path id="fcDraftWire" class="fc-draft-wire hidden" d="" marker-end="url(#fcArrowOk)"></path>
            </svg>
            <div id="fcEdgeBadges" class="fc-edge-badges"></div>
            <div id="fcNodesLayer" class="fc-nodes-layer"></div>
          </div>
          <div class="fc-zoom-hud">
            <button type="button" id="btnFcZoomOut" title="${esc(t('fc_zoom_out'))}">-</button>
            <span id="lblFcZoom">100%</span>
            <button type="button" id="btnFcZoomIn" title="${esc(t('fc_zoom_in'))}">+</button>
          </div>
        </div>
      </div>

      <div id="fcDragGhost" class="fc-drag-ghost hidden"></div>
      <div id="fcInspector" class="fc-inspector"></div>
    `;

    this._bindEvents();
  }

  _renderPalette() {
    const list = document.getElementById('fcPaletteList');
    if (!list) return;
    if (this.flowMode === 'crowd') {
      list.innerHTML = `
        <div class="fc-palette-item type-veh_actor" data-fc-palette="crowd_actor">
          ${iconSvg('user', 'ico sm')}
          <div><b>${esc(t('fc_pal_crowd'))}</b><small>G1 / GX</small></div>
        </div>
        <div class="fc-palette-item type-decision" data-fc-palette="crowd_pin">
          ${iconSvg('circle', 'ico sm')}
          <div><b>${esc(t('fc_pal_pin'))}</b><small>M1 · R (m)</small></div>
        </div>
        <div class="fc-palette-item type-input" data-fc-palette="crowd_return">
          ${iconSvg('check', 'ico sm')}
          <div><b>${esc(t('fc_pal_pin_home'))}</b><small>HOME</small></div>
        </div>
      `;
      return;
    }
    if (this.flowMode === 'vehicle') {
      list.innerHTML = `
        <div class="fc-palette-item type-veh_actor" data-fc-palette="veh_actor">
          ${iconSvg('partForklift', 'ico sm')}
          <div><b>${esc(t('fc_pal_veh'))}</b><small>V1 / VX</small></div>
        </div>
        <div class="fc-palette-item type-decision" data-fc-palette="veh_trigger">
          ${iconSvg('circle', 'ico sm')}
          <div><b>${esc(t('fc_pal_pickup'))}</b><small>${esc(t('fc_pal_pickup_sub'))}</small></div>
        </div>
        <div class="fc-palette-item type-veh_elevator" data-fc-palette="veh_elevator">
          ${iconSvg('layers', 'ico sm')}
          <div><b>${esc(t('fc_pal_elevator'))}</b><small>${esc(t('fc_pal_elevator_sub'))}</small></div>
        </div>
        <div class="fc-palette-item type-process" data-fc-palette="veh_dropoff">
          ${iconSvg('square', 'ico sm')}
          <div><b>${esc(t('fc_pal_dropoff'))}</b><small>C / FG / NG</small></div>
        </div>
        <div class="fc-palette-item type-input" data-fc-palette="veh_return">
          ${iconSvg('check', 'ico sm')}
          <div><b>${esc(t('fc_pal_return'))}</b><small>HOME</small></div>
        </div>
      `;
    } else {
      list.innerHTML = `
        <div class="fc-palette-item type-input" data-fc-palette="input">
          ${iconSvg('circle', 'ico sm')}
          <div><b>Input</b><small>${esc(t('fc_pal_input_sub'))}</small></div>
        </div>
        <div class="fc-palette-item type-process" data-fc-palette="process">
          ${iconSvg('square', 'ico sm')}
          <div><b>${esc(t('fc_pal_station'))}</b><small>A1, A2…</small></div>
        </div>
        <div class="fc-palette-item type-decision" data-fc-palette="decision">
          ${iconSvg('diamond', 'ico sm')}
          <div><b>${esc(t('fc_pal_test'))}</b><small>OK / NG</small></div>
        </div>
        <div class="fc-palette-item type-output" data-fc-palette="output">
          ${iconSvg('check', 'ico sm')}
          <div><b>Output</b><small>${esc(t('fc_pal_output_sub'))}</small></div>
        </div>
      `;
    }
  }

  _viewportToStage(clientX, clientY) {
    const vp = document.getElementById('fcViewport');
    const r = vp.getBoundingClientRect();
    return {
      x: (clientX - r.left - this.pan.x) / this.zoom,
      y: (clientY - r.top - this.pan.y) / this.zoom
    };
  }

  _bindEvents() {
    const vp = document.getElementById('fcViewport');
    const nodesLayer = document.getElementById('fcNodesLayer');
    const badgesLayer = document.getElementById('fcEdgeBadges');
    const inspector = document.getElementById('fcInspector');
    const palette = document.getElementById('fcPalette');
    const dragGhost = document.getElementById('fcDragGhost');

    document.getElementById('fcModeTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fc-mode]');
      if (!btn) return;
      this.setMode(btn.dataset.fcMode, btn.dataset.fcLine || null);
    });

    document.getElementById('btnFcTogglePalette').addEventListener('click', () => {
      const collapsed = palette.classList.toggle('collapsed');
      document.getElementById('btnFcTogglePalette').innerHTML = iconSvg(collapsed ? 'chevronDown' : 'chevronUp', 'ico sm');
    });

    palette.addEventListener('pointerdown', (e) => {
      const item = e.target.closest('.fc-palette-item[data-fc-palette]');
      if (!item || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const nodeType = item.dataset.fcPalette;
      const labelMap = {
        input: 'Input',
        process: t('fc_type_process'),
        decision: t('fc_type_decision'),
        output: 'Output',
        veh_actor: `${t('fc_pal_veh')} (V1 / VX)`,
        veh_trigger: `${t('fc_pal_pickup')} (PX)`,
        veh_elevator: `${t('fc_pal_elevator')} (E1 / EX)`,
        veh_dropoff: `${t('fc_pal_dropoff')} (C)`,
        veh_return: `${t('fc_pal_return')} (HOME)`,
        crowd_actor: `${t('fc_pal_crowd')} (G1)`,
        crowd_pin: `${t('fc_pal_pin')} (M1)`,
        crowd_return: `${t('fc_pal_pin_home')} (HOME)`
      };
      this._drag = {
        kind: 'palette',
        nodeType,
        label: labelMap[nodeType] || 'Khối',
        startX: e.clientX,
        startY: e.clientY,
        moved: false
      };
    });

    document.getElementById('btnFcPlacePin')?.addEventListener('click', () => {
      this.onPlacePin?.();
    });

    document.getElementById('btnFcSyncFromOps').addEventListener('click', () => {
      this.store.snapshot();
      if (this.flowMode === 'crowd') {
        this.store.syncCrowdRoutingFromScene(true);
        this.selectedNodeId = null;
        this.selectedEdgeId = null;
        this.pan = { x: 24, y: 28 };
        this.zoom = 1;
        this.onCommit?.();
      } else if (this.flowMode === 'vehicle') {
        this.store.syncVehicleRoutingFromScene(true);
        this.selectedNodeId = null;
        this.selectedEdgeId = null;
        this.pan = { x: 24, y: 28 };
        this.zoom = 1;
        this.onCommit?.();
      } else {
        const lineKey = this.activeLineKey;
        this.store.syncRoutingFromOperators(true, lineKey);
        this.selectedNodeId = null;
        this.selectedEdgeId = null;
        this.pan = { x: 24, y: 28 };
        this.zoom = 1;
        this.onCommit?.();
      }
      this.render();
    });

    document.getElementById('btnFcAutoLayout').addEventListener('click', () => this._autoLayout());
    document.getElementById('btnResetRouting').addEventListener('click', () => {
      this.store.snapshot();
      if (this.flowMode === 'crowd') {
        this.store.factory.crowdRouting = createDefaultCrowdRouting();
        this.store.syncCrowdRoutingFromScene(true);
        this.onCommit?.();
      } else if (this.flowMode === 'vehicle') {
        this.store.factory.vehicleRouting = createDefaultVehicleRouting();
        this.store.syncVehicleRoutingFromScene(true);
        this.onCommit?.();
      } else {
        const map = ensureLineRoutings(this.store.factory);
        const lk = this.activeLineKey || DEFAULT_LINE_KEY;
        const prev = map[lk] || {};
        const fresh = createDefaultRouting();
        fresh.lineKey = lk;
        fresh.baseLineKey = prev.baseLineKey || lk;
        fresh.lineCode = prev.lineCode || lk;
        fresh.streamCode = prev.streamCode || '';
        fresh.streamLabel = prev.streamLabel || '';
        fresh.autoSync = false;
        map[lk] = fresh;
        if (this.store?.factory?.routing && Object.keys(map).length <= 1) {
          this.store.factory.routing.autoSync = false;
        }
        this.onCommit?.();
      }
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      this.render();
    });

    document.getElementById('inpRoutingInit').addEventListener('change', (e) => {
      if (this.flowMode === 'vehicle' || this.flowMode === 'crowd') return;
      const rt = this._graph();
      const val = String(e.target.value || '').trim() || 'A0';
      this.store.snapshot();
      this._markManualEdit(rt);
      rt.initialLabel = val;
      const inNode = rt.nodes.find(n => n.type === 'input');
      if (inNode) inNode.outputLabel = val;
      this.onCommit?.();
      this.render();
    });

    document.getElementById('btnFcZoomIn').addEventListener('click', () => this._setZoom(this.zoom + 0.12));
    document.getElementById('btnFcZoomOut').addEventListener('click', () => this._setZoom(this.zoom - 0.12));

    vp.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._setZoom(this.zoom + (e.deltaY < 0 ? 0.08 : -0.08));
    }, { passive: false });

    nodesLayer.addEventListener('pointerdown', (e) => {
      const portEl = e.target.closest('.fc-port');
      const nodeEl = e.target.closest('.fc-node');
      if (!nodeEl) return;
      e.stopPropagation();
      const rt = this._graph();
      const nd = rt.nodes.find(n => n.id === nodeEl.dataset.nodeId);
      if (!nd) return;

      this.selectedNodeId = nd.id;
      this.selectedEdgeId = null;

      if (portEl) {
        const portName = portEl.dataset.port;
        const startPt = getPortXY(nd, portName);
        this._drag = {
          kind: 'wire',
          fromId: nd.id,
          fromPort: portName,
          fromPt: startPt,
          curPt: { ...startPt },
          branch: nd.type === 'decision' && (portName === 'bottom' || portName === 'left') ? 'ng' : 'ok'
        };
        this.render();
        return;
      }

      const pt = this._viewportToStage(e.clientX, e.clientY);
      this._drag = {
        kind: 'node',
        nodeId: nd.id,
        offX: pt.x - numOr(nd.x, 0),
        offY: pt.y - numOr(nd.y, 0),
        moved: false,
        snapSaved: false
      };
      this.render();
    });

    vp.addEventListener('pointerdown', (e) => {
      if (
        e.target.closest('.fc-node') ||
        e.target.closest('.fc-edge-pill') ||
        e.target.closest('[data-edge-id]') ||
        e.target.closest('.fc-zoom-hud')
      ) return;
      this.selectedEdgeId = null;
      this._drag = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: this.pan.x,
        origPanY: this.pan.y
      };
      this.render();
    });

    window.addEventListener('pointermove', (e) => {
      if (!this._drag || this.boardEl.classList.contains('hidden')) return;
      const rt = this._graph();
      if (this._drag.kind === 'palette') {
        if (!this._drag.moved && Math.hypot(e.clientX - this._drag.startX, e.clientY - this._drag.startY) > 6) {
          this._drag.moved = true;
          dragGhost.textContent = this._drag.label;
          dragGhost.className = `fc-drag-ghost type-${String(this._drag.nodeType ?? '').replace(/[^a-zA-Z0-9_-]/g, '')}`;
        }
        if (this._drag.moved) {
          dragGhost.style.left = `${e.clientX}px`;
          dragGhost.style.top = `${e.clientY}px`;
          const vr = vp.getBoundingClientRect();
          const inside = e.clientX >= vr.left && e.clientX <= vr.right && e.clientY >= vr.top && e.clientY <= vr.bottom;
          vp.classList.toggle('drop-ready', inside);
        }
        return;
      }
      if (this._drag.kind === 'node') {
        const nd = rt.nodes.find(n => n.id === this._drag.nodeId);
        if (!nd) return;
        if (!this._drag.snapSaved) {
          this.store.snapshot();
          this._drag.snapSaved = true;
        }
        const pt = this._viewportToStage(e.clientX, e.clientY);
        nd.x = Math.max(10, Math.round((pt.x - this._drag.offX) / 10) * 10);
        nd.y = Math.max(10, Math.round((pt.y - this._drag.offY) / 10) * 10);
        this._markManualEdit(rt);
        this._drag.moved = true;
        this._renderEdgesOnly(rt);
        const targetIdStr = String(nd.id ?? '');
        const el = Array.from(nodesLayer.children).find(c => c.dataset?.nodeId === targetIdStr);
        if (el) {
          el.style.left = `${nd.x}px`;
          el.style.top = `${nd.y}px`;
        }
      } else if (this._drag.kind === 'wire') {
        const pt = this._viewportToStage(e.clientX, e.clientY);
        this._drag.curPt = pt;
        const wire = document.getElementById('fcDraftWire');
        if (wire) {
          const b = { x: pt.x, y: pt.y, dirX: -(this._drag.fromPt.dirX || 0), dirY: -(this._drag.fromPt.dirY || 0) };
          wire.setAttribute('d', bezierPath(this._drag.fromPt, b).d);
          wire.classList.remove('hidden');
          wire.classList.toggle('ng', this._drag.branch === 'ng');
        }
      } else if (this._drag.kind === 'pan') {
        this.pan.x = this._drag.origPanX + (e.clientX - this._drag.startX);
        this.pan.y = this._drag.origPanY + (e.clientY - this._drag.startY);
        this._applyTransform();
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!this._drag) return;
      const d = this._drag;
      this._drag = null;
      const draftWire = document.getElementById('fcDraftWire');
      if (draftWire) draftWire.classList.add('hidden');
      dragGhost.classList.add('hidden');
      vp.classList.remove('drop-ready');

      if (d.kind === 'palette') {
        const vr = vp.getBoundingClientRect();
        if (d.moved) {
          if (e.clientX >= vr.left && e.clientX <= vr.right && e.clientY >= vr.top && e.clientY <= vr.bottom) {
            const pt = this._viewportToStage(e.clientX, e.clientY);
            this._createNodeAt(d.nodeType, pt.x, pt.y);
          }
        } else {
          const cx = (vr.width * 0.5 - this.pan.x) / this.zoom;
          const cy = (vr.height * 0.5 - this.pan.y) / this.zoom;
          this._createNodeAt(d.nodeType, cx, cy);
        }
        return;
      }

      if (d.kind === 'node' && d.moved) {
        this.onCommit?.();
        return;
      }

      if (d.kind === 'wire') {
        const pt = this._viewportToStage(e.clientX, e.clientY);
        const rt = this._graph();
        let targetId = null;
        let targetPort = 'left';

        const portEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.fc-port');
        const nodeEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.fc-node');
        if (portEl && nodeEl) {
          targetId = nodeEl.dataset.nodeId;
          targetPort = portEl.dataset.port;
        } else if (nodeEl) {
          targetId = nodeEl.dataset.nodeId;
          const tNd = rt.nodes.find(n => n.id === targetId);
          if (tNd) targetPort = nearestPort(tNd, pt.x, pt.y);
        } else {
          for (const cand of rt.nodes) {
            if (cand.id === d.fromId) continue;
            const dim = nodeDimensions(cand);
            const cx0 = numOr(cand.x, 0);
            const cy0 = numOr(cand.y, 0);
            if (pt.x >= cx0 - 16 && pt.x <= cx0 + dim.w + 16 && pt.y >= cy0 - 16 && pt.y <= cy0 + dim.h + 16) {
              targetId = cand.id;
              targetPort = nearestPort(cand, pt.x, pt.y);
              break;
            }
          }
        }

        if (targetId && targetId !== d.fromId) {
          this.store.snapshot();
          this._markManualEdit(rt);
          if (this.flowMode === 'vehicle') {
            const fromNd = rt.nodes.find(n => n.id === d.fromId);
            if (!fromNd || fromNd.type !== 'veh_actor') {
              // Mỗi chặng Flow Xe sau khối điều kiện có tối đa 1 đầu ra nối tiếp; riêng Khối Xe có thể nối tới nhiều khối Pallet PX
              rt.edges = rt.edges.filter(ex => ex.from !== d.fromId);
            }
          } else if (this.flowMode === 'crowd') {
            const fromNd = rt.nodes.find(n => n.id === d.fromId);
            if (!fromNd || fromNd.type !== 'crowd_actor') {
              // Mỗi Ghim định vị nối tiếp sang 1 Ghim kế tiếp; Khối Đoàn người có thể rẽ nhánh ra nhiều Ghim song song
              rt.edges = rt.edges.filter(ex => ex.from !== d.fromId);
            }
          }
          const dup = rt.edges.find(ex => ex.from === d.fromId && ex.to === targetId && ex.branch === d.branch);
          if (!dup) {
            rt.edges.push({
              id: uid('fe'),
              from: d.fromId,
              fromPort: d.fromPort,
              to: targetId,
              toPort: targetPort,
              branch: d.branch
            });
            this.onCommit?.();
          }
        }
        this.render();
      }
    });

    // Bắt nhấn 2 lần liên tiếp (double-click <= 480ms) ngay từ pointerdown để việc render chọn dây ở click 1 không bao giờ làm hụt click 2!
    const handleRapidEdgePointerDown = (eid, ev) => {
      if (!eid || ev.button !== 0) return false;
      const now = Date.now();
      if (this._lastEdgeDownId === eid && (now - (this._lastEdgeDownTs || 0)) < 480) {
        ev.preventDefault();
        ev.stopPropagation();
        this._lastEdgeDownId = null;
        this._lastEdgeDownTs = 0;
        this._lastEdgeClickId = null;
        this._lastEdgeClickTs = 0;
        this._deleteEdgeById(eid);
        return true;
      }
      this._lastEdgeDownId = eid;
      this._lastEdgeDownTs = now;
      return false;
    };

    badgesLayer.addEventListener('pointerdown', (e) => {
      const btnDel = e.target.closest('[data-edge-act="del"]');
      if (btnDel) return;
      const pill = e.target.closest('.fc-edge-pill');
      if (!pill) return;
      if (handleRapidEdgePointerDown(pill.dataset.edgeId, e)) return;
      e.stopPropagation();
    });

    badgesLayer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edge-act]');
      const pill = e.target.closest('.fc-edge-pill');
      if (!pill) return;
      e.stopPropagation();
      const eid = pill.dataset.edgeId;
      const rt = this._graph();
      const edge = rt.edges.find(x => x.id === eid);
      if (!edge) return;

      if (btn?.dataset.edgeAct === 'del') {
        this._lastEdgeClickId = null;
        this._lastEdgeClickTs = 0;
        this._deleteEdgeById(eid);
        return;
      }

      // Kiểm tra nhấn 2 lần liên tiếp (double-click) TRƯỚC hành động đổi nhánh để nhấn đúp vào nhãn dây luôn XÓA dây!
      const now = Date.now();
      const isRapidSecondClick = this._lastEdgeClickId === eid && (now - (this._lastEdgeClickTs || 0)) < 480;
      if (e.detail >= 2 || isRapidSecondClick) {
        this._lastEdgeClickId = null;
        this._lastEdgeClickTs = 0;
        this._deleteEdgeById(eid);
        return;
      }

      if (btn?.dataset.edgeAct === 'branch' && this.flowMode === 'op') {
        this.store.snapshot();
        this._markManualEdit(rt);
        edge.branch = edge.branch === 'ng' ? 'ok' : 'ng';
        this.onCommit?.();
        this.render();
        return;
      }

      this._lastEdgeClickId = eid;
      this._lastEdgeClickTs = now;
      this.selectedEdgeId = this.selectedEdgeId === eid ? null : eid;
      this.render();
    });

    // Nhấn đúp (double-click) vào bất kỳ nhãn dây nối nào để XÓA ngay lập tức (OP, Flow Xe & Đoàn người)!
    badgesLayer.addEventListener('dblclick', (e) => {
      const pill = e.target.closest('.fc-edge-pill');
      if (!pill) return;
      e.preventDefault();
      e.stopPropagation();
      this._lastEdgeClickId = null;
      this._lastEdgeClickTs = 0;
      this._deleteEdgeById(pill.dataset.edgeId);
    });

    const edgesGroup = document.getElementById('fcEdgesGroup');
    edgesGroup.addEventListener('pointerdown', (e) => {
      const pathEl = e.target.closest('[data-edge-id]');
      if (pathEl) {
        if (handleRapidEdgePointerDown(pathEl.dataset.edgeId, e)) return;
        e.stopPropagation();
      }
    });
    edgesGroup.addEventListener('click', (e) => {
      const pathEl = e.target.closest('[data-edge-id]');
      if (!pathEl) return;
      e.stopPropagation();
      const eid = pathEl.dataset.edgeId;
      const now = Date.now();
      if (e.detail >= 2 || (this._lastEdgeClickId === eid && (now - (this._lastEdgeClickTs || 0)) < 480)) {
        this._lastEdgeClickId = null;
        this._lastEdgeClickTs = 0;
        this._deleteEdgeById(eid);
        return;
      }
      this._lastEdgeClickId = eid;
      this._lastEdgeClickTs = now;
      this.selectedEdgeId = this.selectedEdgeId === eid ? null : eid;
      this.render();
    });

    // Nhấn đúp (double-click) trực tiếp vào đường dây nối trong Flowchart để XÓA (áp dụng đồng bộ cho OP, Xe & Đoàn người)!
    edgesGroup.addEventListener('dblclick', (e) => {
      const pathEl = e.target.closest('[data-edge-id]');
      if (!pathEl) return;
      e.preventDefault();
      e.stopPropagation();
      this._lastEdgeClickId = null;
      this._lastEdgeClickTs = 0;
      this._deleteEdgeById(pathEl.dataset.edgeId);
    });

    inspector.addEventListener('change', (e) => {
      const rt = this._graph();
      const nd = rt.nodes.find(n => n.id === this.selectedNodeId);
      if (!nd) return;
      const field = e.target.dataset.fcField;
      if (!field) return;
      this.store.snapshot();
      this._markManualEdit(rt);
      if (field === 'passRatePct') {
        nd.passRatePct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
      } else if (field === 'thresholdCount') {
        nd.thresholdCount = Math.max(1, Math.round(Number(e.target.value) || 1));
      } else if (field === 'dwellSec') {
        nd.dwellSec = Math.max(0.2, Number(e.target.value) || 2.0);
      } else if (field === 'crowdCount') {
        nd.crowdCount = Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 8)));
      } else if (field === 'speedM_s') {
        nd.speedM_s = Math.max(0.3, Math.min(3.5, Number(e.target.value) || 1.15));
      } else if (field === 'gapSec') {
        nd.gapSec = Math.max(0.15, Math.min(15, Number(e.target.value) || 0.85));
      } else if (field === 'radiusM') {
        nd.radiusM = Math.max(0.4, Math.min(15, Number(e.target.value) || 1.5));
      } else if (field === 'loop') {
        nd.loop = Boolean(e.target.checked);
      } else {
        nd[field] = String(e.target.value || '').trim();
      }
      if (nd.type === 'input' && field === 'outputLabel') {
        rt.initialLabel = nd.outputLabel || 'A0';
      }
      if (this.flowMode === 'vehicle' && field === 'targetPattern' && (nd.type === 'veh_elevator' || nd.type === 'veh_trigger')) {
        const normPat = String(nd.targetPattern || '').trim().toUpperCase();
        const allParts = this.store.factory?.parts || [];
        const matched = normPat
          ? allParts.find(p => {
              if (!p || p.lineId === 'line-struct') return false;
              if (nd.type === 'veh_elevator') {
                if (!isElevatorPart(p)) return false;
              } else if (isElevatorPart(p)) {
                return false;
              }
              return String(p.flowLabel || p.code || p.name || '').trim().toUpperCase() === normPat;
            })
          : null;
        nd.partId = matched?.id || null;
      }
      if (this.flowMode === 'vehicle' && nd.partId && (field === 'vehLabels' || (field === 'targetPattern' && nd.type !== 'veh_elevator' && nd.type !== 'veh_trigger') || field === 'targetLevelId' || (nd.type === 'veh_elevator' && field === 'dwellSec'))) {
        const linkedPart = (this.store.factory?.parts || []).find(pt => pt.id === nd.partId);
        if (linkedPart) {
          if (field === 'targetLevelId') linkedPart.targetLevelId = nd.targetLevelId || null;
          else if (field === 'dwellSec' && nd.type === 'veh_elevator') linkedPart.elevDoorSec = Math.max(0.2, Math.min(30, Number(nd.dwellSec) || 1.0));
          else linkedPart.flowLabel = nd[field];
          this.store.emit('geometry');
        }
      }
      if (this.flowMode === 'crowd' && nd.partId) {
        const linkedPart = (this.store.factory?.parts || []).find(pt => pt.id === nd.partId);
        if (linkedPart) {
          if (nd.type === 'crowd_actor') {
            if (field === 'crowdCode') { linkedPart.crowdCode = nd.crowdCode; linkedPart.flowLabel = nd.crowdCode; }
            if (field === 'crowdCount') linkedPart.crowdCount = nd.crowdCount;
            if (field === 'speedM_s') linkedPart.crowdSpeedM_s = nd.speedM_s;
            if (field === 'gapSec') linkedPart.crowdGapSec = nd.gapSec;
            if (field === 'loop') linkedPart.crowdLoop = nd.loop;
          } else if (nd.type === 'crowd_pin') {
            if (field === 'pinCode') { linkedPart.pinCode = nd.pinCode; linkedPart.flowLabel = nd.pinCode; }
            if (field === 'radiusM') linkedPart.pinRadiusM = nd.radiusM;
            if (field === 'dwellSec') linkedPart.pinDwellSec = nd.dwellSec;
          }
          this.store.emit('geometry');
        }
      }
      this.onCommit?.();
      this.render();
    });

    inspector.addEventListener('input', (e) => {
      if (e.target.dataset.fcField === 'passRatePct') {
        const lbl = inspector.querySelector('#lblFcPassVal');
        if (lbl) lbl.textContent = `${e.target.value}%`;
      }
    });

    inspector.addEventListener('click', (e) => {
      const rt = this._graph();
      const nd = rt.nodes.find(n => n.id === this.selectedNodeId);
      if (!nd) return;

      const sw = e.target.closest('[data-fc-color]');
      if (sw) {
        this.store.snapshot();
        this._markManualEdit(rt);
        nd.color = sw.dataset.fcColor;
        this.onCommit?.();
        this.render();
        return;
      }
      const shBtn = e.target.closest('[data-fc-shape]');
      if (shBtn) {
        this.store.snapshot();
        this._markManualEdit(rt);
        nd.shape = shBtn.dataset.fcShape;
        this.onCommit?.();
        this.render();
        return;
      }
      if (e.target.closest('#btnFcDeleteNode') && rt.nodes.length > 1) {
        this.store.snapshot();
        this._markManualEdit(rt);
        rt.nodes = rt.nodes.filter(n => n.id !== nd.id);
        rt.edges = rt.edges.filter(ed => ed.from !== nd.id && ed.to !== nd.id);
        this.selectedNodeId = rt.nodes[0]?.id || null;
        this.onCommit?.();
        this.render();
      }
    });
  }

  _deleteEdgeById(eid) {
    if (!eid) return false;
    const rt = this._graph();
    const exists = rt.edges.some(x => x.id === eid);
    if (!exists) return false;
    this.store.snapshot();
    this._markManualEdit(rt);
    rt.edges = rt.edges.filter(x => x.id !== eid);
    if (this.selectedEdgeId === eid) this.selectedEdgeId = null;
    this.onCommit?.();
    this.render();
    return true;
  }

  _setZoom(next) {
    this._userZoomed = true;
    this.zoom = Math.max(0.55, Math.min(1.65, Math.round(next * 100) / 100));
    this._applyTransform();
  }

  _applyTransform() {
    const stage = document.getElementById('fcStage');
    const lbl = document.getElementById('lblFcZoom');
    if (stage) stage.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px) scale(${this.zoom})`;
    if (lbl) lbl.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  _createNodeAt(type, centerX, centerY) {
    const rt = this._graph();
    this.store.snapshot();
    this._markManualEdit(rt);
    const nIdx = rt.nodes.length + 1;
    const allParts = this.store.factory?.parts || [];
    const elevCandidates = allParts.filter(p => isElevatorPart(p) && p.lineId !== 'line-struct');
    const activeLvId = this.store.activeLevelId || null;
    const activeZoneId = this.store.isolateTarget?.kind === 'zone'
      ? this.store.isolateTarget.id
      : (this.store.activeZoneId || null);
    const firstElev =
      (activeLvId && activeZoneId
        ? elevCandidates.find(p => (p.levelId || 'lv-1') === activeLvId && p.zoneId === activeZoneId)
        : null) ||
      (activeLvId
        ? elevCandidates.find(p => (p.levelId || 'lv-1') === activeLvId)
        : null) ||
      (activeLvId
        ? elevCandidates.find(p => {
            if (p.targetLevelId === activeLvId) return true;
            const info = this.store.resolveElevatorLevels ? this.store.resolveElevatorLevels(p) : null;
            return Boolean(info?.servedLevels?.some(l => l.id === activeLvId));
          })
        : null) ||
      elevCandidates[0] ||
      allParts.find(p => isElevatorPart(p));
    const defaultElevLbl = firstElev?.flowLabel
      ? String(firstElev.flowLabel).trim()
      : `E${rt.nodes.filter(n => n.type === 'veh_elevator').length + 1}`;
    const spec = {
      input:       { opLabels: 'IN', outputLabel: rt.initialLabel || 'A0', ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#06b6d4' },
      process:     { opLabels: `B${nIdx}`, outputLabel: `KQ${nIdx}`, ngOutputLabel: '', passRatePct: 100, shape: 'rect', color: '#22c55e' },
      decision:    { opLabels: `T${nIdx}`, outputLabel: 'OK', ngOutputLabel: 'NG', passRatePct: 100, shape: 'diamond', color: '#f59e0b' },
      output:      { opLabels: 'OUT', outputLabel: 'OK', ngOutputLabel: '', passRatePct: 100, shape: 'pill', color: '#10b981' },
      veh_actor:   { partId: null, vehLabels: 'VX', title: t('fc_pal_veh'), shape: 'actor', color: '#06b6d4' },
      veh_trigger: { vehLabels: 'VX', targetPattern: 'PX', condition: 'full', thresholdCount: 1, shape: 'pill', color: '#eab308' },
      veh_elevator:{ partId: firstElev?.id || null, targetPattern: defaultElevLbl, targetLevelId: '', action: 'elevator', dwellSec: 1.0, shape: 'rect', color: '#8b5cf6' },
      veh_dropoff: { targetPattern: `C${nIdx > 2 ? nIdx : ''}`, action: 'move_only', dwellSec: 2.5, shape: 'rect', color: '#22c55e' },
      veh_return:  { targetPattern: 'HOME', action: 'park', dwellSec: 0.5, shape: 'pill', color: '#38bdf8' },
      crowd_actor: { partId: null, crowdCode: `G${rt.nodes.filter(n => n.type === 'crowd_actor').length + 1}`, crowdCount: 8, speedM_s: 1.15, gapSec: 0.85, loop: false, title: t('fc_pal_crowd'), shape: 'actor', color: '#0284c7' },
      crowd_pin:   { partId: null, pinCode: `M${rt.nodes.filter(n => n.type === 'crowd_pin').length + 1}`, radiusM: 1.5, dwellSec: 2.5, title: t('fc_pal_pin'), shape: 'pill', color: '#ef4444' },
      crowd_return:{ partId: null, pinCode: 'HOME', radiusM: 1.4, dwellSec: 1.0, title: t('fc_pal_pin_home'), shape: 'pill', color: '#38bdf8' }
    }[type] || { opLabels: `B${nIdx}`, outputLabel: `KQ${nIdx}`, ngOutputLabel: '', passRatePct: 100, shape: 'rect', color: '#22c55e' };

    const dim = nodeDimensions({ type, shape: spec.shape });
    const nx = Math.max(12, Math.round(((centerX ?? 200) - dim.w * 0.5) / 10) * 10);
    const ny = Math.max(12, Math.round(((centerY ?? 150) - dim.h * 0.5) / 10) * 10);

    const newNode = {
      id: uid(this.flowMode === 'vehicle' ? 'vn' : (this.flowMode === 'crowd' ? 'cn' : 'fn')),
      type,
      x: nx,
      y: ny,
      ...spec
    };
    rt.nodes.push(newNode);
    this.selectedNodeId = newNode.id;
    this.onCommit?.();
    this.render();
  }

  _autoLayout() {
    const rt = this._graph();
    this.store.snapshot();
    this._markManualEdit(rt);
    const inDeg = new Map(rt.nodes.map(n => [n.id, 0]));
    for (const e of rt.edges) {
      if (inDeg.has(e.to)) inDeg.set(e.to, inDeg.get(e.to) + 1);
    }
    const layerOf = new Map();
    const q = rt.nodes.filter(n => (inDeg.get(n.id) || 0) === 0).map(n => n.id);
    for (const id of q) layerOf.set(id, 0);
    let head = 0;
    while (head < q.length) {
      const cur = q[head++];
      const curLv = layerOf.get(cur) || 0;
      for (const e of rt.edges) {
        if (e.from !== cur) continue;
        const nextLv = Math.max(layerOf.get(e.to) || 0, curLv + 1);
        if (!layerOf.has(e.to) || nextLv > layerOf.get(e.to)) {
          layerOf.set(e.to, nextLv);
          if (nextLv < rt.nodes.length + 2) q.push(e.to);
        }
      }
    }
    const byLv = new Map();
    for (const n of rt.nodes) {
      const lv = layerOf.get(n.id) ?? 0;
      if (!byLv.has(lv)) byLv.set(lv, []);
      byLv.get(lv).push(n);
    }
    const stepX = this.flowMode === 'vehicle' ? 225 : 195;
    for (const [lv, arr] of byLv.entries()) {
      arr.forEach((nd, i) => {
        nd.x = 40 + lv * stepX;
        nd.y = 85 + i * 130;
      });
    }
    this.pan = { x: 24, y: 28 };
    this.zoom = 1;
    this.onCommit?.();
    this.render();
  }

  _renderEdgesOnly(rt) {
    const g = document.getElementById('fcEdgesGroup');
    const badges = document.getElementById('fcEdgeBadges');
    if (!g || !badges) return;

    const nodeMap = new Map(rt.nodes.map(n => [n.id, n]));
    let svgHtml = '';
    let pillHtml = '';

    for (const e of rt.edges) {
      const src = nodeMap.get(e.from);
      const dst = nodeMap.get(e.to);
      if (!src || !dst) continue;
      const a = getPortXY(src, e.fromPort || 'right');
      const b = getPortXY(dst, e.toPort || 'left');
      const bz = bezierPath(a, b);
      const isNg = e.branch === 'ng';
      const isDec = src.type === 'decision';
      const marker = isNg ? 'url(#fcArrowNg)' : isDec ? 'url(#fcArrowPass)' : 'url(#fcArrowOk)';
      const selCls = this.selectedEdgeId === e.id ? ' selected' : '';
      const brCls = isNg ? ' ng' : isDec ? ' ok' : '';
      const eidEsc = esc(e.id);
      const dEsc = esc(bz.d);

      svgHtml += `<path class="fc-edge-hit" data-edge-id="${eidEsc}" d="${dEsc}"><title>${esc(t('fc_dblclick_del_tip'))}</title></path>`;
      svgHtml += `<path class="fc-edge-line${brCls}${selCls}" data-edge-id="${eidEsc}" d="${dEsc}" marker-end="${marker}"></path>`;

      const showActions = this.selectedEdgeId === e.id || isDec;
      if (showActions) {
        const badgeLabel = isDec ? (isNg ? t('fc_edge_ng') : t('fc_edge_ok')) : t('fc_edge_link');
        pillHtml += `
          <div class="fc-edge-pill${brCls}${selCls}" data-edge-id="${eidEsc}" title="${esc(t('fc_dblclick_del_tip'))}" style="left:${numOr(bz.midX, 0)}px; top:${numOr(bz.midY, 0)}px;">
            ${this.selectedEdgeId === e.id
              ? `${this.flowMode === 'op' ? `<button type="button" data-edge-act="branch" title="${esc(t('fc_edge_flip_tip'))}">${isNg ? 'NG ⇄ OK' : 'OK ⇄ NG'}</button>` : ''}
                 <button type="button" data-edge-act="del" class="del" title="${esc(t('fc_edge_del_tip'))}">✕</button>`
              : `<span>${esc(badgeLabel)}</span>`}
          </div>`;
      }
    }

    g.innerHTML = svgHtml;
    badges.innerHTML = pillHtml;
  }

  _renderNodes(rt) {
    const layer = document.getElementById('fcNodesLayer');
    if (!layer) return;

    const floorCtx = this._buildFloorBadgeContext();

    layer.innerHTML = rt.nodes.map(nd => {
      const dim = nodeDimensions(nd);
      const isSel = this.selectedNodeId === nd.id;
      const cls = ['fc-node', `type-${esc(nd.type)}`, isSel ? 'selected' : ''].filter(Boolean).join(' ');
      const floorTags = this._resolveNodeFloorTags(nd, floorCtx);
      const floorBadgeHtml = this._formatFloorBadgeHtml(floorTags);

      let bodyHtml = '';
      if (nd.type === 'crowd_actor') {
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#0284c7'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_pal_crowd'))}${nd.partId ? ' · 3D' : ''}${floorBadgeHtml}</div>
            <div class="fc-node-title">👥 ${esc(nd.crowdCode || 'G1')} (${numOr(nd.crowdCount, 8)})</div>
            <div class="fc-node-sub">${numOr(nd.speedM_s, 1.15).toFixed(2)} m/s · Δ${numOr(nd.gapSec, 0.85)}s${nd.loop ? ' · ↻' : ''}</div>
          </div>`;
      } else if (nd.type === 'crowd_pin') {
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#ef4444'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_pal_pin'))}${nd.partId ? ' · 3D' : ''}${floorBadgeHtml}</div>
            <div class="fc-node-title">📍 ${esc(nd.pinCode || 'M1')}</div>
            <div class="fc-node-sub">R = ${numOr(nd.radiusM, 1.5).toFixed(1)}m · ${numOr(nd.dwellSec, 2.5)}s</div>
          </div>`;
      } else if (nd.type === 'crowd_return') {
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#38bdf8'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_pal_pin_home'))}</div>
            <div class="fc-node-title">HOME</div>
            <div class="fc-node-sub">${numOr(nd.dwellSec, 1.0)}s</div>
          </div>`;
      } else if (nd.type === 'veh_actor') {
        const linkedPart = nd.partId ? (this.store.factory?.parts || []).find(pt => pt.id === nd.partId) : null;
        const vehTitle = linkedPart
          ? (getLocalizedAssetName(linkedPart, true) || localizeFlowTitle(nd.title))
          : (nd.title ? localizeFlowTitle(nd.title) : t('fc_veh_connect_hint'));
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#06b6d4'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_type_veh_actor'))}${nd.partId ? ' · 3D' : ''}${floorBadgeHtml}</div>
            <div class="fc-node-title">${esc(nd.vehLabels || 'VX')}</div>
            <div class="fc-node-sub">${esc(vehTitle)}</div>
          </div>`;
      } else if (nd.type === 'veh_trigger') {
        const condTxt = nd.condition === 'empty'
          ? t('fc_cond_empty')
          : nd.condition === 'threshold'
            ? t('fc_cond_threshold', { n: numOr(nd.thresholdCount, 1) })
            : t('fc_cond_full');
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#eab308'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_type_veh_trigger', { veh: nd.vehLabels || 'VX' }))}${floorBadgeHtml}</div>
            <div class="fc-node-title">${esc(nd.targetPattern || 'PX')}</div>
            <div class="fc-node-sub">${esc(condTxt)}</div>
          </div>`;
      } else if (nd.type === 'veh_elevator') {
        const allParts = this.store.factory?.parts || [];
        const pat = String(nd.targetPattern || 'E1').trim();
        const elevPart = (nd.partId ? allParts.find(p => p.id === nd.partId) : null) ||
          allParts.find(p => isElevatorPart(p) && String(p.flowLabel || '').trim().toUpperCase() === pat.toUpperCase()) ||
          allParts.find(p => isElevatorPart(p));
        const evInfo = elevPart && this.store.resolveElevatorLevels ? this.store.resolveElevatorLevels(elevPart) : null;
        let lvTxt = t('fc_elev_auto_lv');
        if (nd.targetLevelId) {
          const explicitLv = (this.store.factory?.levels || []).find(l => l.id === nd.targetLevelId);
          if (explicitLv) lvTxt = `→ ${localizeLevelName(explicitLv.name)}`;
        } else if (evInfo?.fromIndex && evInfo?.toIndex) {
          lvTxt = `T${numOr(evInfo.fromIndex, 1)} ⇅ T${numOr(evInfo.toIndex, 2)}`;
        }
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#8b5cf6'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_type_veh_elevator'))}${elevPart ? ' · 3D' : ''}</div>
            <div class="fc-node-title">🛗 ${esc(pat)}</div>
            <div class="fc-node-sub">${esc(lvTxt)} (${numOr(nd.dwellSec, 1.0)}s)</div>
          </div>`;
      } else if (nd.type === 'veh_dropoff') {
        const actTxt = nd.action === 'refill'
          ? t('fc_act_refill')
          : nd.action === 'pass'
            ? t('fc_act_pass')
            : nd.action === 'unload_reset'
              ? t('fc_act_unload_reset')
              : t('fc_act_move');
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#22c55e'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_type_veh_dropoff'))}${floorBadgeHtml}</div>
            <div class="fc-node-title">${esc(nd.targetPattern || 'C')}</div>
            <div class="fc-node-sub">${esc(actTxt)} (${numOr(nd.dwellSec, 2.5)}s)</div>
          </div>`;
      } else if (nd.type === 'veh_return') {
        bodyHtml = `
          <div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#38bdf8'))}"></div>
          <div class="fc-node-inner">
            <div class="fc-node-type">${esc(t('fc_type_veh_return'))}</div>
            <div class="fc-node-title">${esc(nd.targetPattern || 'HOME')}</div>
            <div class="fc-node-sub">${esc(t('fc_wait_new_cmd'))}</div>
          </div>`;
      } else if (nd.type === 'decision') {
        const decColor = esc(safeColor(nd.color, '#f59e0b'));
        const shapeSvg = nd.shape === 'triangle'
          ? `<svg class="fc-shape-bg" viewBox="0 0 146 112" preserveAspectRatio="none">
               <polygon points="73,4 142,107 4,107" fill="rgba(17,25,40,0.94)" stroke="${decColor}" stroke-width="2.2"/>
             </svg>`
          : `<svg class="fc-shape-bg" viewBox="0 0 148 98" preserveAspectRatio="none">
               <polygon points="74,3 144,49 74,95 4,49" fill="rgba(17,25,40,0.94)" stroke="${decColor}" stroke-width="2.2"/>
             </svg>`;
        bodyHtml = `${shapeSvg}
           <div class="fc-node-inner decision ${nd.shape === 'triangle' ? 'tri' : 'dia'}">
             <div class="fc-node-title">${esc(nd.opLabels || 'Test')}${floorBadgeHtml}</div>
             <div class="fc-node-sub">${esc(t('fc_pass_pct', { pct: numOr(nd.passRatePct, 100) }))}</div>
             <div class="fc-dec-tags"><span class="ok">${esc(nd.outputLabel || 'OK')}</span><span class="ng">${esc(nd.ngOutputLabel || 'NG')}</span></div>
           </div>`;
      } else {
        bodyHtml = `<div class="fc-node-bar" style="background:${esc(safeColor(nd.color, '#22c55e'))}"></div>
           <div class="fc-node-inner">
             <div class="fc-node-type">${nd.type === 'input' ? 'INPUT' : nd.type === 'output' ? 'OUTPUT' : esc(t('fc_type_process').toUpperCase())}${floorBadgeHtml}</div>
             <div class="fc-node-title">${esc(nd.type === 'input' ? (nd.outputLabel || 'A0') : (nd.opLabels || '-'))}</div>
             <div class="fc-node-sub">${nd.type === 'input' ? esc(t('fc_in_label_sub')) : esc(t('fc_out_label_sub', { val: nd.outputLabel || '-' }))}</div>
           </div>`;
      }

      return `
        <div class="${cls}" data-node-id="${esc(nd.id)}" style="left:${numOr(nd.x, 0)}px; top:${numOr(nd.y, 0)}px; width:${numOr(dim.w, 150)}px; height:${numOr(dim.h, 72)}px;">
          ${bodyHtml}
          <span class="fc-port top" data-port="top" title="${esc(t('fc_port_top'))}"></span>
          <span class="fc-port right" data-port="right" title="${esc(t('fc_port_right'))}"></span>
          <span class="fc-port bottom" data-port="bottom" title="${esc(nd.type === 'decision' ? t('fc_port_bottom_ng') : t('fc_port_bottom'))}"></span>
          <span class="fc-port left" data-port="left" title="${esc(t('fc_port_left'))}"></span>
        </div>`;
    }).join('');
  }

  _renderInspector(rt) {
    const box = document.getElementById('fcInspector');
    if (!box) return;
    const nd = rt.nodes.find(n => n.id === this.selectedNodeId) || rt.nodes[0];
    if (!nd) { box.innerHTML = ''; return; }
    this.selectedNodeId = nd.id;

    const swatchesHtml = SWATCHES.map(col =>
      `<button type="button" class="fc-swatch${nd.color === col ? ' active' : ''}" data-fc-color="${esc(col)}" style="background:${esc(col)}"></button>`
    ).join('');

    if (this.flowMode === 'crowd') {
      if (nd.type === 'crowd_actor') {
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(t('fc_pal_crowd'))}${nd.partId ? esc(t('fc_insp_sync_3d')) : ''}</span>
          <label class="fc-insp-field">
            <span>${esc(t('code'))}:</span>
            <input type="text" data-fc-field="crowdCode" value="${esc(nd.crowdCode || 'G1')}" placeholder="G1" style="width:72px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('crowd_count'))}:</span>
            <input type="number" data-fc-field="crowdCount" min="1" max="120" step="1" value="${numOr(nd.crowdCount, 8)}" style="width:68px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('crowd_speed'))} (m/s):</span>
            <input type="number" data-fc-field="speedM_s" min="0.3" max="3.5" step="0.05" value="${numOr(nd.speedM_s, 1.15)}" style="width:70px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('crowd_gap'))} (s):</span>
            <input type="number" data-fc-field="gapSec" min="0.15" max="15" step="0.1" value="${numOr(nd.gapSec, 0.85)}" style="width:68px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('crowd_loop'))}:</span>
            <input type="checkbox" data-fc-field="loop" ${nd.loop ? 'checked' : ''} />
          </label>
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      } else {
        const isRet = nd.type === 'crowd_return';
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(isRet ? t('fc_pal_pin_home') : t('fc_pal_pin'))}${nd.partId ? esc(t('fc_insp_sync_3d')) : ''}</span>
          ${!isRet ? `
            <label class="fc-insp-field">
              <span>${esc(t('pin_code'))}:</span>
              <input type="text" data-fc-field="pinCode" value="${esc(nd.pinCode || 'M1')}" placeholder="M1 / MX" style="width:82px" />
            </label>
            <label class="fc-insp-field">
              <span>${esc(t('pin_radius'))} (m):</span>
              <input type="number" data-fc-field="radiusM" min="0.4" max="15" step="0.1" value="${numOr(nd.radiusM, 1.5)}" style="width:70px" />
            </label>
          ` : ''}
          <label class="fc-insp-field">
            <span>${esc(t('pin_dwell'))} (s):</span>
            <input type="number" data-fc-field="dwellSec" min="0.2" max="300" step="0.5" value="${numOr(nd.dwellSec, 2.5)}" style="width:70px" />
          </label>
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      }
      return;
    }

    if (this.flowMode === 'vehicle') {
      if (nd.type === 'veh_actor') {
        const linkedPart = nd.partId ? (this.store.factory?.parts || []).find(pt => pt.id === nd.partId) : null;
        const dispTitle = linkedPart
          ? (getLocalizedAssetName(linkedPart, true) || localizeFlowTitle(nd.title))
          : localizeFlowTitle(nd.title || t('fc_pal_veh'));
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(t('fc_insp_veh_actor'))}${nd.partId ? esc(t('fc_insp_sync_3d')) : ''}</span>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_veh_lbl'))}</span>
            <input type="text" data-fc-field="vehLabels" value="${esc(nd.vehLabels || 'VX')}" placeholder="V1 / VX" style="width:96px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_disp_name'))}</span>
            <input type="text" data-fc-field="title" value="${esc(dispTitle)}" />
          </label>
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      } else if (nd.type === 'veh_trigger') {
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(t('fc_insp_pickup_cond'))}</span>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_src_lbl'))}</span>
            <input type="text" data-fc-field="targetPattern" value="${esc(nd.targetPattern || 'PX')}" placeholder="PX / P1, P2" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_when_run'))}</span>
            <select data-fc-field="condition">
              <option value="full" ${nd.condition !== 'threshold' && nd.condition !== 'empty' ? 'selected' : ''}>${esc(t('fc_insp_cond_opt_full'))}</option>
              <option value="threshold" ${nd.condition === 'threshold' ? 'selected' : ''}>${esc(t('fc_insp_cond_opt_thresh'))}</option>
              <option value="empty" ${nd.condition === 'empty' ? 'selected' : ''}>${esc(t('fc_insp_cond_opt_empty'))}</option>
            </select>
          </label>
          ${nd.condition === 'threshold' ? `
            <label class="fc-insp-field">
              <span>${esc(t('fc_insp_thresh_pcs'))}</span>
              <input type="number" data-fc-field="thresholdCount" min="1" max="9999" value="${numOr(nd.thresholdCount, 1)}" style="width:70px" />
            </label>
          ` : ''}
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_veh_tag'))}</span>
            <input type="text" data-fc-field="vehLabels" value="${esc(nd.vehLabels || 'VX')}" placeholder="VX / V1" style="width:90px" />
          </label>
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      } else if (nd.type === 'veh_elevator') {
        const sortedLevels = [...(this.store.factory?.levels || [])].sort((a, b) => (a.elevation || 0) - (b.elevation || 0));
        const lvOpts = `<option value="" ${!nd.targetLevelId ? 'selected' : ''}>${esc(t('fc_elev_auto_lv'))}</option>` +
          sortedLevels.map((lv, idx) =>
            `<option value="${esc(lv.id)}" ${nd.targetLevelId === lv.id ? 'selected' : ''}>T${numOr(idx + 1, 1)} · ${esc(localizeLevelName(lv.name))}</option>`
          ).join('');
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(t('fc_insp_elevator_badge'))}${nd.partId ? esc(t('fc_insp_sync_3d')) : ''}</span>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_elev_code'))}</span>
            <input type="text" data-fc-field="targetPattern" value="${esc(nd.targetPattern || 'E1')}" placeholder="E1 / EX" style="width:86px" />
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_elev_target_lv'))}</span>
            <select data-fc-field="targetLevelId">${lvOpts}</select>
          </label>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_door_sec'))}</span>
            <input type="number" data-fc-field="dwellSec" min="0.2" max="30" step="0.1" value="${numOr(nd.dwellSec, 1.0)}" style="width:68px" />
          </label>
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      } else {
        const isRet = nd.type === 'veh_return';
        box.innerHTML = `
          <span class="fc-insp-badge">${esc(isRet ? t('fc_insp_return_badge') : t('fc_insp_dropoff_badge'))}</span>
          <label class="fc-insp-field">
            <span>${esc(t('fc_insp_dst_lbl'))}</span>
            <input type="text" data-fc-field="targetPattern" value="${esc(nd.targetPattern || (isRet ? 'HOME' : 'C'))}" placeholder="C, FG, NG, HOME" />
          </label>
          ${!isRet ? `
            <label class="fc-insp-field">
              <span>${esc(t('fc_insp_action'))}</span>
              <select data-fc-field="action">
                <option value="move_only" ${nd.action !== 'refill' && nd.action !== 'pass' && nd.action !== 'unload_reset' ? 'selected' : ''}>${esc(t('fc_insp_act_move'))}</option>
                <option value="unload_reset" ${nd.action === 'unload_reset' ? 'selected' : ''}>${esc(t('fc_insp_act_unload'))}</option>
                <option value="pass" ${nd.action === 'pass' ? 'selected' : ''}>${esc(t('fc_insp_act_pass'))}</option>
              </select>
            </label>
            <label class="fc-insp-field">
              <span>${esc(t('fc_insp_dwell'))}</span>
              <input type="number" data-fc-field="dwellSec" min="0.2" max="120" step="0.5" value="${numOr(nd.dwellSec, 2.5)}" style="width:68px" />
            </label>
          ` : ''}
          <div class="fc-swatches">${swatchesHtml}</div>
          <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
        `;
      }
      return;
    }

    const typeName = nd.type === 'input' ? t('fc_type_input_blk') : nd.type === 'decision' ? t('fc_type_test_blk') : nd.type === 'output' ? t('fc_type_output_blk') : t('fc_type_process');
    const passPctVal = numOr(nd.passRatePct, 100);
    box.innerHTML = `
      <span class="fc-insp-badge">${esc(typeName)}</span>
      <label class="fc-insp-field">
        <span>${esc(nd.type === 'input' ? t('fc_insp_op_code') : t('fc_insp_op_mch'))}</span>
        <input type="text" data-fc-field="opLabels" value="${esc(nd.opLabels)}" placeholder="A1, T1, T2" />
      </label>
      <label class="fc-insp-field">
        <span>${esc(nd.type === 'decision' ? t('fc_insp_ok_lbl') : t('fc_insp_out_lbl'))}</span>
        <input type="text" data-fc-field="outputLabel" value="${esc(nd.outputLabel)}" placeholder="OK" />
      </label>
      ${nd.type === 'decision' ? `
        <label class="fc-insp-field">
          <span>${esc(t('fc_insp_ng_lbl'))}</span>
          <input type="text" data-fc-field="ngOutputLabel" value="${esc(nd.ngOutputLabel || 'NG')}" placeholder="NG" style="width:68px" />
        </label>
        <label class="fc-insp-field">
          <span>${esc(t('fc_insp_pass_rate'))}</span>
          <input type="range" data-fc-field="passRatePct" min="0" max="100" step="5" value="${passPctVal}" />
          <b id="lblFcPassVal">${passPctVal}%</b>
        </label>
        <div class="fc-shape-tog">
          <button type="button" class="${nd.shape !== 'triangle' ? 'active' : ''}" data-fc-shape="diamond">${iconSvg('diamond')} ${esc(t('fc_shape_diamond'))}</button>
          <button type="button" class="${nd.shape === 'triangle' ? 'active' : ''}" data-fc-shape="triangle">${iconSvg('triangle')} ${esc(t('fc_shape_triangle'))}</button>
        </div>
      ` : ''}
      <div class="fc-swatches">${swatchesHtml}</div>
      <button type="button" id="btnFcDeleteNode" class="fc-del-btn" ${rt.nodes.length <= 1 ? 'disabled' : ''}>${iconSvg('trash')} ${esc(t('fc_delete_block'))}</button>
    `;
  }

  render() {
    if (!this.boardEl) return;
    this._buildShell();
    if (this.boardEl.classList.contains('hidden')) return;

    const isVeh = this.flowMode === 'vehicle';
    const isCrowd = this.flowMode === 'crowd';
    const isOp = !isVeh && !isCrowd;
    const lineTabs = this._getAvailableLineTabs();
    if (isOp && (!this.activeLineKey || !lineTabs.some(t => t.key === this.activeLineKey))) {
      const prefixMatch = this.activeLineKey
        ? lineTabs.find(t => t.key.startsWith(`${this.activeLineKey}::`))
        : null;
      this.activeLineKey = prefixMatch?.key || lineTabs[0]?.key || DEFAULT_LINE_KEY;
    }

    const titleEl = document.getElementById('lblFcTitle');
    if (titleEl) titleEl.textContent = isCrowd ? t('rt_crowd_title') : t('fc_title');
    const palEl = document.getElementById('lblFcPaletteHead');
    if (palEl) palEl.textContent = t('fc_blocks');
    const autoBtn = document.getElementById('btnFcAutoLayout');
    if (autoBtn) autoBtn.innerHTML = `${iconSvg('alignCenter', 'ico sm')} ${esc(t('fc_auto_layout'))}`;
    const rstBtn = document.getElementById('btnResetRouting');
    if (rstBtn) rstBtn.innerHTML = `${iconSvg('reset', 'ico sm')} ${esc(t('fc_reset'))}`;
    const pinBtn = document.getElementById('btnFcPlacePin');
    if (pinBtn) {
      pinBtn.classList.toggle('hidden', !isCrowd);
      const lblPin = document.getElementById('lblFcPlacePin');
      if (lblPin) lblPin.textContent = t('rt_add_pin');
    }

    const tabsEl = document.getElementById('fcModeTabs');
    if (tabsEl) {
      tabsEl.innerHTML = lineTabs.map(tab => `
        <button type="button" data-fc-mode="op" data-fc-line="${esc(tab.key)}" class="${isOp && this.activeLineKey === tab.key ? 'active' : ''}">
          ${iconSvg('workflow', 'ico sm')} ${esc(tab.label)}
        </button>
      `).join('') + `
        <button type="button" data-fc-mode="vehicle" class="veh-tab${isVeh ? ' active' : ''}">
          ${iconSvg('partForklift', 'ico sm')} ${esc(t('fc_veh_tab'))}
        </button>
        <button type="button" data-fc-mode="crowd" class="crowd-tab${isCrowd ? ' active' : ''}">
          ${esc(t('rt_tab_crowd'))}
        </button>
      `;
    }

    const activeTabObj = lineTabs.find(tab => tab.key === this.activeLineKey);
    document.getElementById('fcOpInitWrap')?.classList.toggle('hidden', !isOp);
    const syncBtn = document.getElementById('btnFcSyncFromOps');
    if (syncBtn) {
      syncBtn.classList.remove('hidden');
      syncBtn.innerHTML = isCrowd
        ? `${iconSvg('refresh', 'ico sm')} ${esc(t('fc_sync_crowd'))}`
        : isVeh
          ? `${iconSvg('refresh', 'ico sm')} ${esc(t('fc_sync_veh'))}`
          : `${iconSvg('refresh', 'ico sm')} ${esc(t('fc_sync_op'))} (${esc(activeTabObj?.label || t('line_prefix'))})`;
    }

    const sub = document.getElementById('lblFcSubtitle');
    if (sub) {
      sub.textContent = isCrowd
        ? t('rt_crowd_sub')
        : isVeh
          ? t('fc_sub_veh')
          : t('fc_sub_op', { line: activeTabObj?.label || t('line_prefix') });
    }
    const zOut = document.getElementById('btnFcZoomOut');
    if (zOut) zOut.title = t('fc_zoom_out');
    const zIn = document.getElementById('btnFcZoomIn');
    if (zIn) zIn.title = t('fc_zoom_in');

    this._renderPalette();
    const rt = this._graph();
    const inpInit = document.getElementById('inpRoutingInit');
    if (isOp && inpInit && document.activeElement !== inpInit) {
      inpInit.value = rt.initialLabel || 'A0';
    }
    const syncBadge = document.getElementById('lblFcSyncMode');
    if (syncBadge) {
      const isAuto = rt.autoSync !== false;
      if (isVeh || isCrowd) {
        syncBadge.textContent = isAuto ? t('fc_sync_astar') : t('fc_sync_custom');
        syncBadge.className = `fc-sync-badge ${isAuto ? 'auto' : 'manual'}`;
      } else {
        syncBadge.textContent = isAuto ? t('fc_sync_auto_op') : t('fc_sync_custom');
        syncBadge.className = `fc-sync-badge ${isAuto ? 'auto' : 'manual'}`;
      }
    }
    this._renderEdgesOnly(rt);
    this._renderNodes(rt);
    this._renderInspector(rt);
    if (!this._userZoomed) {
      const vp = document.getElementById('fcViewport');
      const maxX = Math.max(400, ...rt.nodes.map(n => numOr(n.x, 0) + nodeDimensions(n).w + 48));
      const vpW = vp?.clientWidth || 0;
      if (vpW > 200 && maxX > vpW) {
        this.zoom = Math.max(0.58, Math.min(1, Math.floor((vpW / maxX) * 95) / 100));
      } else {
        this.zoom = 1;
      }
    }
    this._applyTransform();
  }
}

/**
 * Sinh đồ thị lưu trình OP chuẩn `factory.lineRoutings[lineKey]` từ danh sách `stations` của cầu nối MOI:
 * - Bỏ qua các nút máy Inline tự động (`kind === 'MACHINE'`), ngoại trừ trạm `UNJIG` có OP tháo khuôn
 *   hoặc trạm `JIGLOAD` giữa chuyền khi `opts?.jigLoadHasOp === true`.
 * - Các trạm `T` / `TEST` tự động sinh nút `decision` (hình thoi) với nhánh `OK` đi tiếp và nhánh `NG` rẽ xuống đầu ra `NG`.
 */
export function buildRoutingFromMoiStations(stations = [], lineKey = '', opts = {}) {
  const rawList = Array.isArray(stations)
    ? stations
    : Array.isArray(stations?.stations)
      ? stations.stations
      : [];

  const rawLk = String(lineKey || '').trim();
  const effLk = rawLk ? normalizeLabelKey(rawLk) : DEFAULT_LINE_KEY;
  const baseLk = effLk.includes('::') ? effLk.slice(0, effLk.indexOf('::')) : effLk;
  const initLbl = String(opts?.initialLabel || 'A0').trim() || 'A0';

  const stepItems = [];
  const seenCodes = new Set();

  for (let i = 0; i < rawList.length; i++) {
    const st = rawList[i];
    if (!st || typeof st !== 'object') continue;

    const isMachine = st.kind === 'MACHINE' || Boolean(st.machineAssetId && st.kind !== 'OP');
    const rawCode = String(st.stationCode || st.defaultCode || '').trim();
    const normCode = normalizeLabelKey(rawCode);
    const defCode = normalizeLabelKey(st.defaultCode || '');
    const aid = String(st.machineAssetId || '').trim().toUpperCase();
    const isJigLoad = Boolean(
      st.isVirtualJigLoad ||
        aid === 'VIRTUAL_JIGLOAD_STATION' ||
        defCode === 'JIGLOAD' ||
        normCode === 'JIGLOAD'
    );
    const isUnjig = Boolean(
      st.isVirtualUnjig ||
        aid === 'VIRTUAL_UNJIG_STATION' ||
        defCode === 'UNJIG' ||
        normCode === 'UNJIG'
    );

    if (isMachine) {
      if (isJigLoad) {
        if (opts?.jigLoadHasOp !== true) continue;
      } else if (isUnjig) {
        const unjigHasOp =
          opts?.unjigHasOp !== undefined ? Boolean(opts.unjigHasOp) : st.hasDefaultOp !== false;
        if (!unjigHasOp) continue;
      } else {
        continue;
      }
    }

    const code = rawCode || (isUnjig ? 'UNJIG' : isJigLoad ? 'JIGLOAD' : `ST${i + 1}`);
    const key = normalizeLabelKey(code);
    if (!key || key === 'IN' || key === 'OUT' || key === 'NG' || seenCodes.has(key)) continue;
    seenCodes.add(key);

    const fam = String(st.family || '').trim().toUpperCase();
    const isTest =
      !isUnjig &&
      !isJigLoad &&
      (fam === 'TEST' ||
        /^(T|FT|FCT|ICT|TST|TEST|ATE|HIPOT|BURN|AGING|RF)\d*$/i.test(code) ||
        Boolean(st.isTest));

    const rawPass = Number(st.passRatePct ?? opts?.defaultPassRatePct ?? 100);
    const passRatePct = Number.isFinite(rawPass) ? Math.max(0, Math.min(100, rawPass)) : 100;

    stepItems.push({
      code,
      key,
      isTest,
      passRatePct
    });
  }

  const midY = 140;
  const nodes = [
    {
      id: 'fn-in',
      type: 'input',
      lineKey: effLk,
      x: 36,
      y: midY,
      opLabels: 'IN',
      outputLabel: initLbl,
      ngOutputLabel: '',
      passRatePct: 100,
      shape: 'pill',
      color: '#06b6d4'
    }
  ];
  const edges = [];
  const decisionIds = [];
  const usedNodeIds = new Set(['fn-in', 'fn-ok', 'fn-ng']);

  let prevId = 'fn-in';
  let col = 1;
  let edgeSeq = 1;

  for (let idx = 0; idx < stepItems.length; idx++) {
    const item = stepItems[idx];
    const isLast = idx === stepItems.length - 1;
    const slug = item.key.toLowerCase().replace(/[^a-z0-9_-]/g, '') || `s${idx + 1}`;
    let id = `fn-${slug}`;
    if (usedNodeIds.has(id)) id = `fn-${slug}-${idx + 1}`;
    usedNodeIds.add(id);

    const outLabel = item.isTest ? (isLast ? 'OK' : item.code) : item.code;
    const paletteColor = SWATCHES[(idx % (SWATCHES.length - 2)) + 1] || '#22c55e';

    nodes.push({
      id,
      type: item.isTest ? 'decision' : 'process',
      lineKey: effLk,
      x: 36 + col * 190,
      y: item.isTest ? midY - 14 : midY,
      opLabels: item.code,
      outputLabel: outLabel,
      ngOutputLabel: item.isTest ? 'NG' : '',
      passRatePct: item.isTest ? item.passRatePct : 100,
      shape: item.isTest ? 'diamond' : 'rect',
      color: item.isTest ? '#f59e0b' : paletteColor
    });

    edges.push({
      id: `fe-${edgeSeq++}`,
      from: prevId,
      fromPort: 'right',
      to: id,
      toPort: 'left',
      branch: 'ok'
    });

    if (item.isTest) decisionIds.push(id);
    prevId = id;
    col += 1;
  }

  const outX = 36 + col * 190;
  const lastOutLabel = stepItems.length
    ? String(nodes[nodes.length - 1]?.outputLabel || 'OK').trim() || 'OK'
    : initLbl;

  nodes.push({
    id: 'fn-ok',
    type: 'output',
    lineKey: effLk,
    x: outX,
    y: decisionIds.length ? Math.max(70, midY - 45) : midY,
    opLabels: 'OUT',
    outputLabel: lastOutLabel,
    ngOutputLabel: '',
    passRatePct: 100,
    shape: 'pill',
    color: '#10b981'
  });

  edges.push({
    id: 'fe-out',
    from: prevId,
    fromPort: 'right',
    to: 'fn-ok',
    toPort: 'left',
    branch: 'ok'
  });

  if (decisionIds.length > 0) {
    nodes.push({
      id: 'fn-ng',
      type: 'output',
      lineKey: effLk,
      x: outX,
      y: 265,
      opLabels: 'NG',
      outputLabel: 'NG',
      ngOutputLabel: '',
      passRatePct: 100,
      shape: 'pill',
      color: '#f43f5e'
    });

    for (let i = 0; i < decisionIds.length; i++) {
      edges.push({
        id: `fe-ng-${i + 1}`,
        from: decisionIds[i],
        fromPort: 'bottom',
        to: 'fn-ng',
        toPort: 'left',
        branch: 'ng'
      });
    }
  }

  return ensureRoutingGraph({
    initialLabel: initLbl,
    autoSync: opts?.autoSync === true,
    lineKey: effLk,
    baseLineKey: baseLk,
    lineCode: rawLk || (effLk === DEFAULT_LINE_KEY ? '' : effLk),
    streamCode: '',
    streamLabel: rawLk && effLk !== DEFAULT_LINE_KEY ? `Chuyền ${rawLk}` : '',
    nodes,
    edges
  });
}
