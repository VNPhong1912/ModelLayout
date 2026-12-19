// ==========================================================================
// Hệ Thống Mô Phỏng Đoàn Người Di Chuyển (Pedestrian Crowd Flow) & Ghim Định Vị
// - Lưu trình riêng biệt: Đoàn người (G1, G2...) -> Chuỗi Ghim định vị (M1 -> M2 -> M3...)
// - Mỗi Ghim định vị (LGC_WAYPOINT_PIN_01) có phạm vi bán kính R (mét) kiểu Google Maps
// - Vật lý dòng người thực tế: xuất phát/đến nơi lệch pha (người trước người sau),
//   tốc độ cá nhân hóa, trễ/nghẽn tự nhiên tại hành lang hẹp, nhường đường 2 chiều với Xe,
//   tuyệt đối KHÔNG đi xuyên tường/máy/băng tải/người và KHÔNG nhảy cóc vị trí.
// ==========================================================================

import {
  normalizeLabelKey,
  splitLabelList,
  isCrowdGroupPart,
  isWaypointPinPart,
  isOpPartContract,
  isVehicleCapablePart
} from '../core/assetContract.js';
import { uid } from '../core/schema.js';

const HUMAN_RADIUS_M = 0.23;
const HUMAN_PAIR_DIST_M = 0.49;
const STATION_OP_BUFFER_M = 0.52;
const VEHICLE_BUFFER_M = 0.30;

function detHash01(seed) {
  let x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function matchesPinPattern(patternRaw, candidateLabelRaw) {
  const cand = normalizeLabelKey(candidateLabelRaw);
  if (!cand) return false;
  const tokens = splitLabelList(patternRaw);
  if (!tokens.length) return false;
  for (const rawTok of tokens) {
    const tok = normalizeLabelKey(rawTok);
    if (!tok) continue;
    if (tok === '*' || tok === 'ALL' || tok === 'MX') {
      if (tok === 'MX') {
        if (/^M\d+/i.test(cand) || cand.startsWith('M')) return true;
      } else {
        return true;
      }
    }
    if (tok.endsWith('X') && tok.length >= 2) {
      const prefix = tok.slice(0, -1);
      if (cand.startsWith(prefix)) return true;
    }
    if (tok.endsWith('*') && tok.length >= 2) {
      const prefix = tok.slice(0, -1);
      if (cand.startsWith(prefix)) return true;
    }
    if (tok === cand) return true;
  }
  return false;
}

export function createDefaultCrowdRouting() {
  return {
    enabled: true,
    autoSync: true,
    nodes: [
      {
        id: 'cn-g1',
        type: 'crowd_actor',
        partId: null,
        x: 44,
        y: 110,
        crowdCode: 'G1',
        crowdCount: 8,
        speedM_s: 1.15,
        gapSec: 0.85,
        loop: false,
        title: 'Đoàn người',
        shape: 'actor',
        color: '#0284c7'
      },
      {
        id: 'cn-m1',
        type: 'crowd_pin',
        partId: null,
        x: 274,
        y: 110,
        pinCode: 'M1',
        radiusM: 1.5,
        dwellSec: 2.5,
        title: 'Ghim định vị M1',
        shape: 'pill',
        color: '#ef4444'
      }
    ],
    edges: [
      { id: 'ce-1', from: 'cn-g1', fromPort: 'right', to: 'cn-m1', toPort: 'left', branch: 'ok' }
    ]
  };
}

export function ensureCrowdRoutingGraph(raw) {
  if (!raw || !Array.isArray(raw.nodes) || !raw.nodes.length) {
    const def = createDefaultCrowdRouting();
    if (raw && typeof raw === 'object') {
      def.enabled = raw.enabled !== false;
      def.autoSync = raw.autoSync !== false;
    }
    return def;
  }
  return {
    enabled: raw.enabled !== false,
    autoSync: raw.autoSync !== false,
    nodes: raw.nodes.map((n, idx) => {
      const t = (n.type === 'crowd_actor' || n.type === 'crowd_pin' || n.type === 'crowd_return')
        ? n.type
        : 'crowd_pin';
      return {
        id: n.id || `cn-${idx + 1}`,
        type: t,
        partId: n.partId || null,
        levelId: n.levelId ? String(n.levelId) : null,
        x: Number(n.x ?? (44 + idx * 225)),
        y: Number(n.y ?? 110),
        crowdCode: String(n.crowdCode || 'G1').trim() || 'G1',
        crowdCount: Math.max(1, Math.min(120, Math.round(Number(n.crowdCount ?? 8) || 8))),
        speedM_s: Math.max(0.3, Math.min(3.5, Number(n.speedM_s ?? 1.15) || 1.15)),
        gapSec: Math.max(0.15, Math.min(15, Number(n.gapSec ?? 0.85) || 0.85)),
        loop: Boolean(n.loop),
        pinCode: String(n.pinCode || (t === 'crowd_return' ? 'HOME' : `M${idx}`)).trim() || 'M1',
        radiusM: Math.max(0.4, Math.min(15, Number(n.radiusM ?? 1.5) || 1.5)),
        dwellSec: Math.max(0.2, Math.min(300, Number(n.dwellSec ?? 2.5) || 2.5)),
        title: String(n.title || (t === 'crowd_actor' ? 'Đoàn người' : t === 'crowd_return' ? 'Quay về điểm xuất phát' : 'Ghim định vị')),
        shape: n.shape || (t === 'crowd_actor' ? 'actor' : 'pill'),
        color: n.color || (t === 'crowd_actor' ? '#0284c7' : t === 'crowd_return' ? '#38bdf8' : '#ef4444')
      };
    }),
    edges: Array.isArray(raw.edges)
      ? raw.edges.map((e, i) => ({
          id: e.id || `ce-${i + 1}`,
          from: e.from,
          fromPort: e.fromPort || 'right',
          to: e.to,
          toPort: e.toPort || 'left',
          branch: 'ok'
        }))
      : []
  };
}

export function buildCrowdRoutingFromScene(factory, prevRaw = null, force = false) {
  const parts = (factory?.parts || []).filter(p => p && p.id !== '__ghost__' && p.lineId !== 'line-struct');
  const crowdParts = parts
    .filter(p => isCrowdGroupPart(p))
    .sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));
  const pinParts = parts
    .filter(p => isWaypointPinPart(p))
    .sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));

  const cr = prevRaw ? ensureCrowdRoutingGraph(prevRaw) : createDefaultCrowdRouting();
  const partById = new Map(parts.map(p => [p.id, p]));
  const validPartIds = new Set([...crowdParts.map(p => p.id), ...pinParts.map(p => p.id)]);
  const resolveNodeLevelId = (nd) => {
    if (nd?.partId && partById.has(nd.partId)) return partById.get(nd.partId).levelId || 'lv-1';
    return nd?.levelId || 'lv-1';
  };

  if (force || (!prevRaw && (crowdParts.length || pinParts.length))) {
    const nodes = [];
    const edges = [];
    let ei = 1;

    if (!crowdParts.length && !pinParts.length) {
      return createDefaultCrowdRouting();
    }

    const actorNodes = crowdParts.map((cp, idx) => {
      const code = String(cp.crowdCode || cp.flowLabel || `G${idx + 1}`).trim() || `G${idx + 1}`;
      const nd = {
        id: `cn-g-${cp.id}`,
        type: 'crowd_actor',
        partId: cp.id,
        levelId: cp.levelId || 'lv-1',
        x: 44,
        y: 80 + idx * 124,
        crowdCode: code,
        crowdCount: Math.max(1, Math.min(120, Math.round(Number(cp.crowdCount ?? 8) || 8))),
        speedM_s: Math.max(0.3, Math.min(3.5, Number(cp.crowdSpeedM_s ?? 1.15) || 1.15)),
        gapSec: Math.max(0.15, Math.min(15, Number(cp.crowdGapSec ?? 0.85) || 0.85)),
        loop: Boolean(cp.crowdLoop),
        title: cp.name || 'Đoàn người',
        shape: 'actor',
        color: '#0284c7'
      };
      nodes.push(nd);
      return nd;
    });

    const pinNodes = pinParts.map((pp, idx) => {
      const code = String(pp.pinCode || pp.flowLabel || `M${idx + 1}`).trim() || `M${idx + 1}`;
      const nd = {
        id: `cn-m-${pp.id}`,
        type: 'crowd_pin',
        partId: pp.id,
        levelId: pp.levelId || 'lv-1',
        x: 274 + idx * 215,
        y: 80,
        pinCode: code,
        radiusM: Math.max(0.4, Math.min(15, Number(pp.pinRadiusM ?? 1.5) || 1.5)),
        dwellSec: Math.max(0.2, Math.min(300, Number(pp.pinDwellSec ?? 2.5) || 2.5)),
        title: pp.name || `Ghim ${code}`,
        shape: 'pill',
        color: '#ef4444'
      };
      nodes.push(nd);
      return nd;
    });

    if (!actorNodes.length) {
      const defaultLvId = pinNodes[0]?.levelId || 'lv-1';
      const placeholderActor = {
        id: 'cn-g1',
        type: 'crowd_actor',
        partId: null,
        levelId: defaultLvId,
        x: 44,
        y: 80,
        crowdCode: 'G1',
        crowdCount: 8,
        speedM_s: 1.15,
        gapSec: 0.85,
        loop: false,
        title: 'Đoàn người',
        shape: 'actor',
        color: '#0284c7'
      };
      nodes.unshift(placeholderActor);
      actorNodes.push(placeholderActor);
    }

    // Nhóm các Ghim định vị theo từng tầng (levelId) để nối tuyến độc lập theo tầng
    const pinsByLv = new Map();
    for (const pn of pinNodes) {
      const lv = pn.levelId || 'lv-1';
      if (!pinsByLv.has(lv)) pinsByLv.set(lv, []);
      pinsByLv.get(lv).push(pn);
    }
    for (const ac of actorNodes) {
      const lvPins = pinsByLv.get(ac.levelId || 'lv-1') || [];
      if (lvPins.length) {
        edges.push({ id: `ce-${ei++}`, from: ac.id, fromPort: 'right', to: lvPins[0].id, toPort: 'left', branch: 'ok' });
      }
    }
    for (const lvPins of pinsByLv.values()) {
      for (let i = 0; i < lvPins.length - 1; i++) {
        edges.push({ id: `ce-${ei++}`, from: lvPins[i].id, fromPort: 'right', to: lvPins[i + 1].id, toPort: 'left', branch: 'ok' });
      }
    }

    return ensureCrowdRoutingGraph({ enabled: true, autoSync: true, nodes, edges });
  }

  // Incremental sync preserving existing links
  let nodes = cr.nodes.filter(n => !n.partId || validPartIds.has(n.partId));
  let edges = [...cr.edges];
  const usedEdgeIds = new Set(edges.map(e => e.id));
  let ei = edges.length + 1;
  const nextEdgeId = () => {
    while (usedEdgeIds.has(`ce-${ei}`)) ei += 1;
    const id = `ce-${ei++}`;
    usedEdgeIds.add(id);
    return id;
  };

  // Sync properties of already-linked parts
  for (const nd of nodes) {
    if (!nd.partId) continue;
    const p = partById.get(nd.partId);
    if (!p) continue;
    nd.levelId = p.levelId || 'lv-1';
    if (nd.type === 'crowd_actor') {
      nd.crowdCode = String(p.crowdCode || p.flowLabel || nd.crowdCode || 'G1').trim();
      nd.crowdCount = Math.max(1, Math.min(120, Math.round(Number(p.crowdCount ?? nd.crowdCount ?? 8) || 8)));
      nd.speedM_s = Math.max(0.3, Math.min(3.5, Number(p.crowdSpeedM_s ?? nd.speedM_s ?? 1.15) || 1.15));
      nd.gapSec = Math.max(0.15, Math.min(15, Number(p.crowdGapSec ?? nd.gapSec ?? 0.85) || 0.85));
      nd.loop = Boolean(p.crowdLoop ?? nd.loop);
      nd.title = p.name || nd.title;
    } else if (nd.type === 'crowd_pin') {
      nd.pinCode = String(p.pinCode || p.flowLabel || nd.pinCode || 'M1').trim();
      nd.radiusM = Math.max(0.4, Math.min(15, Number(p.pinRadiusM ?? nd.radiusM ?? 1.5) || 1.5));
      nd.dwellSec = Math.max(0.2, Math.min(300, Number(p.pinDwellSec ?? nd.dwellSec ?? 2.5) || 2.5));
      nd.title = p.name || nd.title;
    }
  }

  // Bind or create crowd_actor nodes
  const allowAutoEdges = cr.autoSync !== false;
  for (const cp of crowdParts) {
    if (nodes.some(n => n.type === 'crowd_actor' && n.partId === cp.id)) continue;
    const cpLvId = cp.levelId || 'lv-1';
    const code = String(cp.crowdCode || cp.flowLabel || 'G1').trim();
    const unlinked = nodes.find(n =>
      n.type === 'crowd_actor' &&
      !n.partId &&
      (!n.levelId || n.levelId === cpLvId) &&
      (normalizeLabelKey(n.crowdCode) === normalizeLabelKey(code) || (allowAutoEdges && nodes.filter(x => x.type === 'crowd_actor').length === 1))
    );
    if (unlinked) {
      unlinked.partId = cp.id;
      unlinked.levelId = cpLvId;
      unlinked.crowdCode = code;
      unlinked.crowdCount = Math.max(1, Math.min(120, Math.round(Number(cp.crowdCount ?? 8) || 8)));
      unlinked.speedM_s = Math.max(0.3, Math.min(3.5, Number(cp.crowdSpeedM_s ?? 1.15) || 1.15));
      unlinked.gapSec = Math.max(0.15, Math.min(15, Number(cp.crowdGapSec ?? 0.85) || 0.85));
      unlinked.loop = Boolean(cp.crowdLoop);
      unlinked.title = cp.name || 'Đoàn người';
    } else {
      const yPos = 80 + nodes.filter(n => n.type === 'crowd_actor').length * 124;
      const newActor = {
        id: `cn-g-${cp.id}`,
        type: 'crowd_actor',
        partId: cp.id,
        levelId: cpLvId,
        x: 44,
        y: yPos,
        crowdCode: code,
        crowdCount: Math.max(1, Math.min(120, Math.round(Number(cp.crowdCount ?? 8) || 8))),
        speedM_s: Math.max(0.3, Math.min(3.5, Number(cp.crowdSpeedM_s ?? 1.15) || 1.15)),
        gapSec: Math.max(0.15, Math.min(15, Number(cp.crowdGapSec ?? 0.85) || 0.85)),
        loop: Boolean(cp.crowdLoop),
        title: cp.name || 'Đoàn người',
        shape: 'actor',
        color: '#0284c7'
      };
      nodes.push(newActor);
      const firstPinSameLv = nodes.find(n => n.type === 'crowd_pin' && resolveNodeLevelId(n) === cpLvId);
      if (firstPinSameLv && allowAutoEdges) {
        edges.push({ id: nextEdgeId(), from: newActor.id, fromPort: 'right', to: firstPinSameLv.id, toPort: 'left', branch: 'ok' });
      }
    }
  }

  // Bind or create crowd_pin nodes
  for (const pp of pinParts) {
    if (nodes.some(n => n.type === 'crowd_pin' && n.partId === pp.id)) continue;
    const ppLvId = pp.levelId || 'lv-1';
    const code = String(pp.pinCode || pp.flowLabel || 'M1').trim();
    const unlinked = nodes.find(n =>
      n.type === 'crowd_pin' &&
      !n.partId &&
      (!n.levelId || n.levelId === ppLvId) &&
      (normalizeLabelKey(n.pinCode) === normalizeLabelKey(code) || (allowAutoEdges && normalizeLabelKey(n.pinCode) === 'M1'))
    );
    if (unlinked) {
      unlinked.partId = pp.id;
      unlinked.levelId = ppLvId;
      unlinked.pinCode = code;
      unlinked.radiusM = Math.max(0.4, Math.min(15, Number(pp.pinRadiusM ?? 1.5) || 1.5));
      unlinked.dwellSec = Math.max(0.2, Math.min(300, Number(pp.pinDwellSec ?? 2.5) || 2.5));
      unlinked.title = pp.name || `Ghim ${code}`;
    } else {
      const existingPinsAll = nodes.filter(n => n.type === 'crowd_pin');
      const existingPinsLv = existingPinsAll.filter(n => resolveNodeLevelId(n) === ppLvId);
      const prevTailPin = [...existingPinsLv].reverse().find(pn => !edges.some(e => e.from === pn.id));
      const newPin = {
        id: `cn-m-${pp.id}`,
        type: 'crowd_pin',
        partId: pp.id,
        levelId: ppLvId,
        x: 274 + existingPinsAll.length * 215,
        y: prevTailPin ? prevTailPin.y : 80,
        pinCode: code,
        radiusM: Math.max(0.4, Math.min(15, Number(pp.pinRadiusM ?? 1.5) || 1.5)),
        dwellSec: Math.max(0.2, Math.min(300, Number(pp.pinDwellSec ?? 2.5) || 2.5)),
        title: pp.name || `Ghim ${code}`,
        shape: 'pill',
        color: '#ef4444'
      };
      nodes.push(newPin);
      if (allowAutoEdges) {
        if (prevTailPin) {
          edges.push({ id: nextEdgeId(), from: prevTailPin.id, fromPort: 'right', to: newPin.id, toPort: 'left', branch: 'ok' });
        } else {
          for (const ac of nodes.filter(n => n.type === 'crowd_actor' && resolveNodeLevelId(n) === ppLvId)) {
            if (!edges.some(e => e.from === ac.id)) {
              edges.push({ id: nextEdgeId(), from: ac.id, fromPort: 'right', to: newPin.id, toPort: 'left', branch: 'ok' });
            }
          }
        }
      }
    }
  }

  const nodeIds = new Set(nodes.map(n => n.id));
  edges = edges.filter(e => nodeIds.has(e.from) && nodeIds.has(e.to));
  return ensureCrowdRoutingGraph({
    ...cr,
    enabled: cr.enabled !== false,
    autoSync: allowAutoEdges,
    nodes,
    edges
  });
}

/**
 * Trích xuất các tuyến di chuyển của từng Đoàn người (hỗ trợ nối tiếp M1 -> M2 -> M3
 * và hỗ trợ rẽ nhánh nếu 1 Đoàn nối ra nhiều Ghim song song!).
 */
export function extractCrowdFlowChains(crRaw) {
  const cr = ensureCrowdRoutingGraph(crRaw);
  if (cr.enabled === false) return [];
  const byId = new Map(cr.nodes.map(n => [n.id, n]));
  const outgoing = new Map();
  for (const e of cr.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from).push(e.to);
  }

  const actorRoutes = [];
  for (const actor of cr.nodes) {
    if (actor.type !== 'crowd_actor') continue;
    const firstTargets = outgoing.get(actor.id) || [];
    const branches = [];

    for (const firstId of firstTargets) {
      const steps = [];
      let curId = firstId;
      const seen = new Set([actor.id]);
      let hasCycleToFirst = false;
      while (curId && steps.length < 24) {
        if (seen.has(curId)) {
          if (curId === firstId) hasCycleToFirst = true;
          break;
        }
        seen.add(curId);
        const nd = byId.get(curId);
        if (nd && (nd.type === 'crowd_pin' || nd.type === 'crowd_return')) {
          steps.push(nd);
        }
        const nextList = outgoing.get(curId) || [];
        curId = nextList[0] || null;
      }
      if (steps.length) {
        branches.push({ steps, loopEdge: hasCycleToFirst });
      }
    }

    actorRoutes.push({
      actor,
      branches
    });
  }
  return actorRoutes;
}

// ==========================================================================
// HÌNH HỌC VA CHẠM CHÍNH XÁC 2D (OBB & TƯỜNG) + TÌM ĐƯỜNG ĐI BỘ A*
// ==========================================================================
function pushCircleOutOfOBB2D(px, pz, radiusM, obb) {
  const dx = px - obb.cx;
  const dz = pz - obb.cz;
  const lx = dx * obb.ux + dz * obb.uz;
  const lz = dx * obb.vx + dz * obb.vz;

  const qx = Math.max(-obb.hl, Math.min(obb.hl, lx));
  const qz = Math.max(-obb.hw, Math.min(obb.hw, lz));
  const rx = lx - qx;
  const rz = lz - qz;
  const d2 = rx * rx + rz * rz;
  const r2 = radiusM * radiusM;
  if (d2 >= r2) return null;

  let nlx = 0;
  let nlz = 0;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    const push = radiusM - d;
    nlx = lx + (rx / d) * push;
    nlz = lz + (rz / d) * push;
  } else {
    // Center is inside OBB: push out through the nearest face
    const penPosX = (obb.hl + radiusM) - lx;
    const penNegX = lx - (-obb.hl - radiusM);
    const penPosZ = (obb.hw + radiusM) - lz;
    const penNegZ = lz - (-obb.hw - radiusM);
    const minPen = Math.min(penPosX, penNegX, penPosZ, penNegZ);
    if (minPen === penPosX) { nlx = obb.hl + radiusM; nlz = lz; }
    else if (minPen === penNegX) { nlx = -obb.hl - radiusM; nlz = lz; }
    else if (minPen === penPosZ) { nlx = lx; nlz = obb.hw + radiusM; }
    else { nlx = lx; nlz = -obb.hw - radiusM; }
  }

  return {
    x: obb.cx + nlx * obb.ux + nlz * obb.vx,
    z: obb.cz + nlx * obb.uz + nlz * obb.vz
  };
}

function circleOverlapsOBB2D(px, pz, radiusM, obb) {
  const dx = px - obb.cx;
  const dz = pz - obb.cz;
  const lx = Math.abs(dx * obb.ux + dz * obb.uz);
  const lz = Math.abs(dx * obb.vx + dz * obb.vz);
  if (lx > obb.hl + radiusM || lz > obb.hw + radiusM) return false;
  if (lx <= obb.hl || lz <= obb.hw) return true;
  const ex = lx - obb.hl;
  const ez = lz - obb.hw;
  return (ex * ex + ez * ez) < (radiusM * radiusM);
}

function pushCircleOutOfSegment2D(px, pz, radiusM, seg) {
  const abx = seg.bx - seg.ax;
  const abz = seg.bz - seg.az;
  const l2 = abx * abx + abz * abz;
  const t = l2 > 1e-8 ? Math.max(0, Math.min(1, ((px - seg.ax) * abx + (pz - seg.az) * abz) / l2)) : 0;
  const qx = seg.ax + t * abx;
  const qz = seg.az + t * abz;
  const dx = px - qx;
  const dz = pz - qz;
  const minD = radiusM + seg.halfThk;
  const d2 = dx * dx + dz * dz;
  if (d2 >= minD * minD) return null;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    return {
      x: qx + (dx / d) * minD,
      z: qz + (dz / d) * minD
    };
  }
  const len = Math.sqrt(l2) || 1;
  const nx = -abz / len;
  const nz = abx / len;
  return { x: qx + nx * minD, z: qz + nz * minD };
}

function makePartOBB(part, extraMarginM = 0) {
  const cx = (part.x || 0) * 0.001;
  const cz = (part.y || 0) * 0.001;
  const th = -((part.rotDeg || 0) * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  // In Three.js: worldX = cx + lx*cos(ry) + lz*sin(ry), worldZ = cz - lx*sin(ry) + lz*cos(ry) where ry = -rotDeg
  // Wait: since ry = -degToRad(rotDeg), cos(ry) = cos(r), sin(ry) = -sin(r):
  // worldX = cx + lx*cos(r) - lz*sin(r); worldZ = cz + lx*sin(r) + lz*cos(r)!
  const r = ((part.rotDeg || 0) * Math.PI) / 180;
  const ux = Math.cos(r);
  const uz = Math.sin(r);
  const vx = -Math.sin(r);
  const vz = Math.cos(r);
  return {
    id: part.id,
    cx,
    cz,
    ux,
    uz,
    vx,
    vz,
    hl: Math.max(0.05, (part.l || 1000) * 0.0005) + extraMarginM,
    hw: Math.max(0.05, (part.w || 800) * 0.0005) + extraMarginM
  };
}

function isPartSolidForPedestrian(part) {
  if (!part || part.id === '__ghost__' || part.lineId === 'line-struct') return false;
  const aid = String(part.assetId || '');
  if (isCrowdGroupPart(part) || isWaypointPinPart(part)) return false;
  // Working OPs and Vehicles are handled as dynamic obstacles with exact live coordinates!
  if (isOpPartContract(part) || isVehicleCapablePart(part) || part.groupId === 7 || part.groupId === 2) return false;
  // Pass-through conveyor gate and cleanroom/high-speed doors allow humans to walk through
  if (
    aid === 'CNV_GATE_PASS_01' ||
    aid === 'FAC_CLEANROOM_DOOR_01' ||
    aid === 'FAC_HIGH_SPEED_DOOR_01' ||
    part.shape === 'door' ||
    part.shape === 'roller_door' ||
    part.shape === 'window'
  ) {
    return false;
  }
  // Overhead structures / elevated conveyors above human head height (>= 1.82m) are walkable underneath
  if (Number(part.z || 0) >= 1820) return false;
  // Small products / PCBs / jigs carried on conveyors are not floor obstacles
  if (aid.startsWith('PRD_') || (aid.startsWith('JIG_') && !aid.includes('LIFTER') && !aid.includes('INVERTER'))) {
    return false;
  }
  return true;
}

export function computePedestrianGridSpec(spanX, spanZ, baseCellM = 0.34, maxCells = 180000) {
  const sx = Math.max(16, Number(spanX) || 16);
  const sz = Math.max(16, Number(spanZ) || 16);
  const exceeds = sx > 130 || sz > 90;
  let cellM = exceeds
    ? Math.max(Number(baseCellM) || 0.34, 0.5)
    : Math.max(0.25, Number(baseCellM) || 0.34);
  const areaCapCell = Math.sqrt((sx * sz) / (maxCells * 0.96));
  if (areaCapCell > cellM) {
    cellM = Math.ceil(areaCapCell * 100) / 100;
  }
  let cols = Math.max(16, Math.ceil(sx / cellM));
  let rows = Math.max(16, Math.ceil(sz / cellM));
  while (cols * rows > maxCells) {
    cellM = Math.round((cellM + 0.05) * 100) / 100;
    cols = Math.max(16, Math.ceil(sx / cellM));
    rows = Math.max(16, Math.ceil(sz / cellM));
  }
  return { cellM, cols, rows, totalCells: cols * rows, spanX: sx, spanZ: sz };
}

const OCTANT_DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.70710678, 0.70710678], [0.70710678, -0.70710678],
  [-0.70710678, 0.70710678], [-0.70710678, -0.70710678]
];

function computeLevelSlabChecksum(factory, levelId) {
  const slabs = factory?.slabs;
  if (!Array.isArray(slabs) || !slabs.length) return 0;
  let h = 17;
  for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i];
    if (!s || (s.levelId || 'lv-1') !== levelId) continue;
    h = (((h * 31) + Math.round(s.x || 0)) | 0);
    h = (((h * 31) + Math.round(s.y || 0)) | 0);
    h = (((h * 31) + Math.round(s.w || 0)) | 0);
    h = (((h * 31) + Math.round(s.d || 0)) | 0);
  }
  return h;
}

class PedestrianWorld {
  constructor(factory, levelId = 'lv-1', cellM = 0.34) {
    this.levelId = levelId;
    this.cellM = cellM;
    this.staticObbs = [];
    this.wallSegments = [];
    this.levelSlabs = [];
    this.enforceSlabBounds = false;
    this._obbBuckets = new Map();
    this._wallBuckets = new Map();
    this.slabChecksum = computeLevelSlabChecksum(factory, levelId);
    this._build(factory);
  }

  _isRawPointOnLevelSlab(px, pz) {
    if (!this.enforceSlabBounds) return true;
    for (let i = 0; i < this.levelSlabs.length; i++) {
      const s = this.levelSlabs[i];
      if (px >= s.x0 - 0.02 && px <= s.x1 + 0.02 && pz >= s.z0 - 0.02 && pz <= s.z1 + 0.02) {
        return true;
      }
    }
    return false;
  }

  isOnWalkableSlab(wx, wz, marginM = HUMAN_RADIUS_M) {
    if (!this.enforceSlabBounds) return true;
    if (!this._isRawPointOnLevelSlab(wx, wz)) return false;
    const m = Math.max(0, Number(marginM) || 0);
    if (m <= 1e-4) return true;
    const d = m * 0.70710678;
    return (
      this._isRawPointOnLevelSlab(wx + m, wz) &&
      this._isRawPointOnLevelSlab(wx - m, wz) &&
      this._isRawPointOnLevelSlab(wx, wz + m) &&
      this._isRawPointOnLevelSlab(wx, wz - m) &&
      this._isRawPointOnLevelSlab(wx + d, wz + d) &&
      this._isRawPointOnLevelSlab(wx + d, wz - d) &&
      this._isRawPointOnLevelSlab(wx - d, wz + d) &&
      this._isRawPointOnLevelSlab(wx - d, wz - d)
    );
  }

  _clampToLevelSlabs(wx, wz, marginM = HUMAN_RADIUS_M) {
    if (!this.enforceSlabBounds || this.isOnWalkableSlab(wx, wz, marginM)) {
      return { x: wx, z: wz };
    }
    let bestX = wx;
    let bestZ = wz;
    let bestD2 = Infinity;
    const reqM = Math.max(0.05, Number(marginM) || HUMAN_RADIUS_M);
    for (let i = 0; i < this.levelSlabs.length; i++) {
      const s = this.levelSlabs[i];
      const effM = Math.min(reqM, (s.x1 - s.x0) * 0.4, (s.z1 - s.z0) * 0.4);
      const cx = Math.max(s.x0, Math.min(s.x1, wx));
      const cz = Math.max(s.z0, Math.min(s.z1, wz));
      const minX = this._isRawPointOnLevelSlab(s.x0 - 0.05, cz) ? s.x0 : (s.x0 + effM);
      const maxX = this._isRawPointOnLevelSlab(s.x1 + 0.05, cz) ? s.x1 : (s.x1 - effM);
      const minZ = this._isRawPointOnLevelSlab(cx, s.z0 - 0.05) ? s.z0 : (s.z0 + effM);
      const maxZ = this._isRawPointOnLevelSlab(cx, s.z1 + 0.05) ? s.z1 : (s.z1 - effM);
      const qx = Math.max(minX, Math.min(maxX, wx));
      const qz = Math.max(minZ, Math.min(maxZ, wz));
      const d2 = (qx - wx) * (qx - wx) + (qz - wz) * (qz - wz);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = qx;
        bestZ = qz;
      }
    }
    if (!this.isOnWalkableSlab(bestX, bestZ, reqM)) {
      for (let iter = 0; iter < 4 && !this.isOnWalkableSlab(bestX, bestZ, reqM); iter++) {
        let pushX = 0;
        let pushZ = 0;
        for (let k = 0; k < 8; k++) {
          const ux = OCTANT_DIRS[k][0];
          const uz = OCTANT_DIRS[k][1];
          if (!this._isRawPointOnLevelSlab(bestX + ux * reqM, bestZ + uz * reqM)) {
            let lo = 0;
            let hi = reqM;
            for (let b = 0; b < 5; b++) {
              const mid = (lo + hi) * 0.5;
              if (this._isRawPointOnLevelSlab(bestX + ux * mid, bestZ + uz * mid)) lo = mid;
              else hi = mid;
            }
            const pen = (reqM - lo) + 0.015;
            pushX -= ux * pen;
            pushZ -= uz * pen;
          }
        }
        bestX += pushX;
        bestZ += pushZ;
      }
    }
    return { x: bestX, z: bestZ };
  }

  _build(factory) {
    const parts = (factory?.parts || []).filter(p => (p.levelId || 'lv-1') === this.levelId);
    const paths = (factory?.paths || []).filter(p => (p.levelId || 'lv-1') === this.levelId);
    const markings = (factory?.floorMarkings || []).filter(m => (m.levelId || 'lv-1') === this.levelId);
    const rawSlabs = Array.isArray(factory?.slabs) ? factory.slabs : [];
    this.levelSlabs = rawSlabs
      .filter(s => s && (s.levelId || 'lv-1') === this.levelId && Number(s.w) > 0 && Number(s.d) > 0)
      .map(s => ({
        id: s.id,
        x0: Number(s.x || 0) * 0.001,
        z0: Number(s.y || 0) * 0.001,
        x1: (Number(s.x || 0) + Number(s.w || 0)) * 0.001,
        z1: (Number(s.y || 0) + Number(s.d || 0)) * 0.001
      }));
    this.enforceSlabBounds = this.levelId !== 'lv-1' && this.levelSlabs.length > 0;

    let minX, minZ, maxX, maxZ;
    if (this.enforceSlabBounds) {
      minX = Infinity;
      minZ = Infinity;
      maxX = -Infinity;
      maxZ = -Infinity;
      for (const s of this.levelSlabs) {
        minX = Math.min(minX, s.x0 - 3.5);
        minZ = Math.min(minZ, s.z0 - 3.5);
        maxX = Math.max(maxX, s.x1 + 3.5);
        maxZ = Math.max(maxZ, s.z1 + 3.5);
      }
    } else {
      minX = -2;
      minZ = -2;
      maxX = Math.max(18, (factory?.meta?.width || 36000) * 0.001) + 2;
      maxZ = Math.max(14, (factory?.meta?.depth || 24000) * 0.001) + 2;
      for (const s of this.levelSlabs) {
        minX = Math.min(minX, s.x0 - 3);
        minZ = Math.min(minZ, s.z0 - 3);
        maxX = Math.max(maxX, s.x1 + 3);
        maxZ = Math.max(maxZ, s.z1 + 3);
      }
    }

    for (const p of parts) {
      const px = (p.x || 0) * 0.001;
      const pz = (p.y || 0) * 0.001;
      minX = Math.min(minX, px - 5);
      minZ = Math.min(minZ, pz - 5);
      maxX = Math.max(maxX, px + 5);
      maxZ = Math.max(maxZ, pz + 5);
      if (isPartSolidForPedestrian(p)) {
        this.staticObbs.push(makePartOBB(p, 0.03));
      }
    }

    for (const m of markings) {
      const x0 = m.x * 0.001, z0 = m.y * 0.001;
      const x1 = (m.x + m.w) * 0.001, z1 = (m.y + m.d) * 0.001;
      minX = Math.min(minX, x0 - 4);
      minZ = Math.min(minZ, z0 - 4);
      maxX = Math.max(maxX, x1 + 4);
      maxZ = Math.max(maxZ, z1 + 4);
      // Hazard / Keep-clear zones (Red-White fire/electrical & Yellow-Black hazard) block pedestrian shortcuts too
      if (m.markingType === 'red_white_keepclear' || m.markingType === 'red_white_keep_clear' || m.markingType === 'yellow_black_hazard') {
        this.staticObbs.push({
          id: `mk-${m.id}`,
          cx: (x0 + x1) * 0.5,
          cz: (z0 + z1) * 0.5,
          ux: 1, uz: 0,
          vx: 0, vz: 1,
          hl: Math.max(0.1, (x1 - x0) * 0.5),
          hw: Math.max(0.1, (z1 - z0) * 0.5)
        });
      }
    }

    for (const path of paths) {
      if (path.kind === 'aisle_5s' || path.kind === 'walkway') continue;
      const pts = path.points || [];
      const halfThk = Math.max(0.11, (path.width || 220) * 0.0005);
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i].x * 0.001, az = pts[i].y * 0.001;
        const bx = pts[i + 1].x * 0.001, bz = pts[i + 1].y * 0.001;
        minX = Math.min(minX, ax - 3, bx - 3);
        minZ = Math.min(minZ, az - 3, bz - 3);
        maxX = Math.max(maxX, ax + 3, bx + 3);
        maxZ = Math.max(maxZ, az + 3, bz + 3);
        this.wallSegments.push({ ax, az, bx, bz, halfThk });
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = -2;
      maxX = Math.max(18, (factory?.meta?.width || 36000) * 0.001) + 2;
    }
    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      minZ = -2;
      maxZ = Math.max(14, (factory?.meta?.depth || 24000) * 0.001) + 2;
    }
    if (maxX - minX < 16) {
      const cx = (minX + maxX) * 0.5;
      minX = cx - 8;
      maxX = cx + 8;
    }
    if (maxZ - minZ < 16) {
      const cz = (minZ + maxZ) * 0.5;
      minZ = cz - 8;
      maxZ = cz + 8;
    }

    const spec = computePedestrianGridSpec(maxX - minX, maxZ - minZ, this.cellM, 180000);
    this.cellM = spec.cellM;
    this.originX = minX;
    this.originZ = minZ;
    this.cols = spec.cols;
    this.rows = spec.rows;
    const nCells = spec.totalCells;
    this.blocked = new Uint8Array(nCells);
    this.cost = new Float32Array(nCells);
    this.cost.fill(1.0);

    // Prefer 5S Yellow walkways slightly so crowds naturally use main aisles when convenient
    for (const path of paths) {
      if (path.kind !== 'aisle_5s' && path.kind !== 'walkway') continue;
      const pts = path.points || [];
      const halfW = Math.max(0.45, (path.width || 1500) * 0.0005);
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i].x * 0.001, az = pts[i].y * 0.001;
        const bx = pts[i + 1].x * 0.001, bz = pts[i + 1].y * 0.001;
        const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - halfW - this.originX) / this.cellM));
        const c1 = Math.min(this.cols - 1, Math.ceil((Math.max(ax, bx) + halfW - this.originX) / this.cellM));
        const r0 = Math.max(0, Math.floor((Math.min(az, bz) - halfW - this.originZ) / this.cellM));
        const r1 = Math.min(this.rows - 1, Math.ceil((Math.max(az, bz) + halfW - this.originZ) / this.cellM));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const wx = this.originX + (c + 0.5) * this.cellM;
            const wz = this.originZ + (r + 0.5) * this.cellM;
            const hit = pushCircleOutOfSegment2D(wx, wz, halfW, { ax, az, bx, bz, halfThk: 0 });
            if (hit) this.cost[r * this.cols + c] = 0.78;
          }
        }
      }
    }

    // Rasterize upper-floor slab perimeter + static OBBs + walls with pedestrian body margin + soft shoulder buffer
    const navRad = HUMAN_RADIUS_M + 0.07;
    const softRad = HUMAN_RADIUS_M + 0.34;
    if (this.enforceSlabBounds) {
      for (let r = 0; r < this.rows; r++) {
        const wz = this.originZ + (r + 0.5) * this.cellM;
        const rowOff = r * this.cols;
        for (let c = 0; c < this.cols; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const idx = rowOff + c;
          if (!this.isOnWalkableSlab(wx, wz, navRad)) {
            this.blocked[idx] = 1;
          } else if (!this.isOnWalkableSlab(wx, wz, softRad)) {
            this.cost[idx] = Math.max(this.cost[idx], 1.55);
          }
        }
      }
    }
    for (const obb of this.staticObbs) {
      const bound = Math.hypot(obb.hl, obb.hw) + softRad;
      const c0 = Math.max(0, Math.floor((obb.cx - bound - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((obb.cx + bound - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((obb.cz - bound - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((obb.cz + bound - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          const idx = r * this.cols + c;
          if (circleOverlapsOBB2D(wx, wz, navRad, obb)) {
            this.blocked[idx] = 1;
          } else if (circleOverlapsOBB2D(wx, wz, softRad, obb)) {
            this.cost[idx] = Math.max(this.cost[idx], 1.55);
          }
        }
      }
    }

    for (const seg of this.wallSegments) {
      const pad = seg.halfThk + softRad;
      const c0 = Math.max(0, Math.floor((Math.min(seg.ax, seg.bx) - pad - this.originX) / this.cellM));
      const c1 = Math.min(this.cols - 1, Math.ceil((Math.max(seg.ax, seg.bx) + pad - this.originX) / this.cellM));
      const r0 = Math.max(0, Math.floor((Math.min(seg.az, seg.bz) - pad - this.originZ) / this.cellM));
      const r1 = Math.min(this.rows - 1, Math.ceil((Math.max(seg.az, seg.bz) + pad - this.originZ) / this.cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const wx = this.originX + (c + 0.5) * this.cellM;
          const wz = this.originZ + (r + 0.5) * this.cellM;
          const idx = r * this.cols + c;
          if (pushCircleOutOfSegment2D(wx, wz, navRad, seg)) {
            this.blocked[idx] = 1;
          } else if (pushCircleOutOfSegment2D(wx, wz, softRad, seg)) {
            this.cost[idx] = Math.max(this.cost[idx], 1.55);
          }
        }
      }
    }

    // Build 4m x 4m static OBB & wall spatial buckets (padded by 1.05m so any query radius <= 1.0m inspects 1 cell in exact insertion order)
    this._obbBuckets.clear();
    this._wallBuckets.clear();
    const padStatic = 1.05;
    for (const obb of this.staticObbs) {
      const hx = Math.abs(obb.ux) * obb.hl + Math.abs(obb.vx) * obb.hw + padStatic;
      const hz = Math.abs(obb.uz) * obb.hl + Math.abs(obb.vz) * obb.hw + padStatic;
      const gx0 = Math.floor((obb.cx - hx) * 0.25);
      const gx1 = Math.floor((obb.cx + hx) * 0.25);
      const gz0 = Math.floor((obb.cz - hz) * 0.25);
      const gz1 = Math.floor((obb.cz + hz) * 0.25);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const key = ((gx + 32768) << 16) | ((gz + 32768) & 0xFFFF);
          let b = this._obbBuckets.get(key);
          if (!b) { b = []; this._obbBuckets.set(key, b); }
          b.push(obb);
        }
      }
    }
    for (const seg of this.wallSegments) {
      const padW = (seg.halfThk || 0.11) + padStatic;
      const gx0 = Math.floor((Math.min(seg.ax, seg.bx) - padW) * 0.25);
      const gx1 = Math.floor((Math.max(seg.ax, seg.bx) + padW) * 0.25);
      const gz0 = Math.floor((Math.min(seg.az, seg.bz) - padW) * 0.25);
      const gz1 = Math.floor((Math.max(seg.az, seg.bz) + padW) * 0.25);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const key = ((gx + 32768) << 16) | ((gz + 32768) & 0xFFFF);
          let b = this._wallBuckets.get(key);
          if (!b) { b = []; this._wallBuckets.set(key, b); }
          b.push(seg);
        }
      }
    }
  }

  isPointClear(wx, wz, radiusM = HUMAN_RADIUS_M, extraObbs = null, stationOps = null) {
    if (this.enforceSlabBounds && !this.isOnWalkableSlab(wx, wz, Math.max(0.05, radiusM))) {
      return false;
    }
    const useBucket = radiusM <= 1.0;
    const cellKey = useBucket ? (((Math.floor(wx * 0.25) + 32768) << 16) | ((Math.floor(wz * 0.25) + 32768) & 0xFFFF)) : 0;
    const walls = useBucket ? (this._wallBuckets.get(cellKey) || []) : this.wallSegments;
    for (let i = 0; i < walls.length; i++) {
      if (pushCircleOutOfSegment2D(wx, wz, radiusM, walls[i])) return false;
    }
    const obbs = useBucket ? (this._obbBuckets.get(cellKey) || []) : this.staticObbs;
    for (let i = 0; i < obbs.length; i++) {
      if (circleOverlapsOBB2D(wx, wz, radiusM, obbs[i])) return false;
    }
    if (extraObbs) {
      for (const vObb of extraObbs) {
        if (circleOverlapsOBB2D(wx, wz, radiusM, vObb)) return false;
      }
    }
    if (stationOps) {
      for (const sop of stationOps) {
        if (Math.hypot(wx - sop.x, wz - sop.z) < radiusM + 0.27) return false;
      }
    }
    return true;
  }

  pushOutPoint(wx, wz, radiusM = HUMAN_RADIUS_M, vehicleObbs = null) {
    let x = wx;
    let z = wz;
    const useBucket = radiusM <= 1.0;
    for (let pass = 0; pass < 2; pass++) {
      if (this.enforceSlabBounds) {
        const clamped = this._clampToLevelSlabs(x, z, radiusM);
        x = clamped.x;
        z = clamped.z;
      }
      if (vehicleObbs) {
        for (const vObb of vehicleObbs) {
          const fixed = pushCircleOutOfOBB2D(x, z, radiusM + 0.04, vObb);
          if (fixed) { x = fixed.x; z = fixed.z; }
        }
      }
      const obbKey = useBucket ? (((Math.floor(x * 0.25) + 32768) << 16) | ((Math.floor(z * 0.25) + 32768) & 0xFFFF)) : 0;
      const obbs = useBucket ? (this._obbBuckets.get(obbKey) || []) : this.staticObbs;
      for (let i = 0; i < obbs.length; i++) {
        const fixed = pushCircleOutOfOBB2D(x, z, radiusM, obbs[i]);
        if (fixed) { x = fixed.x; z = fixed.z; }
      }
      const wallKey = useBucket ? (((Math.floor(x * 0.25) + 32768) << 16) | ((Math.floor(z * 0.25) + 32768) & 0xFFFF)) : 0;
      const walls = useBucket ? (this._wallBuckets.get(wallKey) || []) : this.wallSegments;
      for (let i = 0; i < walls.length; i++) {
        const fixed = pushCircleOutOfSegment2D(x, z, radiusM, walls[i]);
        if (fixed) { x = fixed.x; z = fixed.z; }
      }
    }
    if (this.enforceSlabBounds) {
      const clamped = this._clampToLevelSlabs(x, z, radiusM);
      x = clamped.x;
      z = clamped.z;
    }
    return { x, z };
  }

  hasLineOfSight(ax, az, bx, bz, radiusM = HUMAN_RADIUS_M + 0.06, extraObbs = null) {
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 0.04) return true;
    const steps = Math.max(2, Math.ceil(dist / 0.14));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      if (!this.isPointClear(px, pz, radiusM, extraObbs, null)) return false;
    }
    return true;
  }

  _worldToCell(wx, wz) {
    const c = Math.max(0, Math.min(this.cols - 1, Math.floor((wx - this.originX) / this.cellM)));
    const r = Math.max(0, Math.min(this.rows - 1, Math.floor((wz - this.originZ) / this.cellM)));
    return { c, r };
  }

  _cellToWorld(c, r) {
    return {
      x: this.originX + (c + 0.5) * this.cellM,
      z: this.originZ + (r + 0.5) * this.cellM
    };
  }

  _nearestWalkableCell(c0, r0, tempBlocked = null, maxRing = 14) {
    const idx0 = r0 * this.cols + c0;
    if (!this.blocked[idx0] && !(tempBlocked && tempBlocked[idx0])) return { c: c0, r: r0 };
    let best = null;
    let bestD2 = Infinity;
    for (let ring = 1; ring <= maxRing; ring++) {
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== ring) continue;
          const nc = c0 + dc;
          const nr = r0 + dr;
          if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
          const ni = nr * this.cols + nc;
          if (this.blocked[ni] || (tempBlocked && tempBlocked[ni])) continue;
          const d2 = dc * dc + dr * dr;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = { c: nc, r: nr };
          }
        }
      }
      if (best) return best;
    }
    return { c: c0, r: r0 };
  }

  findPath(startXZ, goalXZ, dynamicObbs = null) {
    if (this.hasLineOfSight(startXZ.x, startXZ.z, goalXZ.x, goalXZ.z, HUMAN_RADIUS_M + 0.08, dynamicObbs)) {
      return [
        { x: startXZ.x, z: startXZ.z },
        { x: goalXZ.x, z: goalXZ.z }
      ];
    }

    let tempBlocked = null;
    if (dynamicObbs && dynamicObbs.length) {
      tempBlocked = new Uint8Array(this.cols * this.rows);
      for (const vObb of dynamicObbs) {
        const bound = Math.hypot(vObb.hl, vObb.hw) + HUMAN_RADIUS_M + 0.1;
        const c0 = Math.max(0, Math.floor((vObb.cx - bound - this.originX) / this.cellM));
        const c1 = Math.min(this.cols - 1, Math.ceil((vObb.cx + bound - this.originX) / this.cellM));
        const r0 = Math.max(0, Math.floor((vObb.cz - bound - this.originZ) / this.cellM));
        const r1 = Math.min(this.rows - 1, Math.ceil((vObb.cz + bound - this.originZ) / this.cellM));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const wx = this.originX + (c + 0.5) * this.cellM;
            const wz = this.originZ + (r + 0.5) * this.cellM;
            if (circleOverlapsOBB2D(wx, wz, HUMAN_RADIUS_M + 0.06, vObb)) {
              tempBlocked[r * this.cols + c] = 1;
            }
          }
        }
      }
    }

    const scRaw = this._worldToCell(startXZ.x, startXZ.z);
    const gcRaw = this._worldToCell(goalXZ.x, goalXZ.z);
    const sc = this._nearestWalkableCell(scRaw.c, scRaw.r, tempBlocked);
    const gc = this._nearestWalkableCell(gcRaw.c, gcRaw.r, tempBlocked);

    const cols = this.cols;
    const rows = this.rows;
    const nCells = cols * rows;
    const startIdx = sc.r * cols + sc.c;
    const goalIdx = gc.r * cols + gc.c;

    if (startIdx === goalIdx) {
      const gPt = this.isPointClear(goalXZ.x, goalXZ.z, HUMAN_RADIUS_M, dynamicObbs)
        ? { x: goalXZ.x, z: goalXZ.z }
        : this._cellToWorld(gc.c, gc.r);
      return [{ x: startXZ.x, z: startXZ.z }, gPt];
    }

    const gScore = new Float32Array(nCells);
    gScore.fill(1e9);
    const parent = new Int32Array(nCells);
    parent.fill(-1);
    const closed = new Uint8Array(nCells);

    // Compact binary min-heap for < 1.5ms A*
    const heapIdx = [];
    const heapF = [];
    const pushHeap = (idx, f) => {
      let i = heapIdx.length;
      heapIdx.push(idx);
      heapF.push(f);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        const ti = heapIdx[p]; heapIdx[p] = heapIdx[i]; heapIdx[i] = ti;
        const tf = heapF[p]; heapF[p] = heapF[i]; heapF[i] = tf;
        i = p;
      }
    };
    const popHeap = () => {
      const top = heapIdx[0];
      const lastI = heapIdx.pop();
      const lastF = heapF.pop();
      if (heapIdx.length > 0) {
        heapIdx[0] = lastI;
        heapF[0] = lastF;
        let i = 0;
        const n = heapIdx.length;
        while (true) {
          let s = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < n && heapF[l] < heapF[s]) s = l;
          if (r < n && heapF[r] < heapF[s]) s = r;
          if (s === i) break;
          const ti = heapIdx[s]; heapIdx[s] = heapIdx[i]; heapIdx[i] = ti;
          const tf = heapF[s]; heapF[s] = heapF[i]; heapF[i] = tf;
          i = s;
        }
      }
      return top;
    };

    const dirs = [
      [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
      [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]
    ];

    gScore[startIdx] = 0;
    pushHeap(startIdx, Math.hypot(gc.c - sc.c, gc.r - sc.r));

    let found = false;
    while (heapIdx.length > 0) {
      const cur = popHeap();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goalIdx) {
        found = true;
        break;
      }
      const cr = Math.floor(cur / cols);
      const cc = cur - cr * cols;
      const baseG = gScore[cur];

      for (let d = 0; d < 8; d++) {
        const dc = dirs[d][0];
        const dr = dirs[d][1];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const ni = nr * cols + nc;
        if (closed[ni] || this.blocked[ni] || (tempBlocked && tempBlocked[ni])) continue;
        // Prevent diagonal corner cutting adjacent to blocked cells
        if (dc !== 0 && dr !== 0) {
          const adj1 = cr * cols + nc;
          const adj2 = nr * cols + cc;
          if (this.blocked[adj1] || this.blocked[adj2] || (tempBlocked && (tempBlocked[adj1] || tempBlocked[adj2]))) {
            continue;
          }
        }
        const ng = baseG + dirs[d][2] * this.cost[ni];
        if (ng < gScore[ni]) {
          gScore[ni] = ng;
          parent[ni] = cur;
          const h = Math.hypot(gc.c - nc, gc.r - nr) * 0.92;
          pushHeap(ni, ng + h);
        }
      }
    }

    let targetTraceIdx = goalIdx;
    if (!found) {
      // If dynamic vehicle blocked the corridor temporarily, retry ignoring dynamic vehicles (pedestrian will yield smoothly in place)
      if (dynamicObbs && dynamicObbs.length) {
        return this.findPath(startXZ, goalXZ, null);
      }
      // Route only up to the nearest reachable cell within the connected walkable floor component (never cut across walls or empty air outside upper-floor slabs!)
      let bestReachIdx = startIdx;
      let bestReachD2 = Infinity;
      for (let idx = 0; idx < nCells; idx++) {
        if (!closed[idx] || this.blocked[idx]) continue;
        const r = Math.floor(idx / cols);
        const c = idx - r * cols;
        const wx = this.originX + (c + 0.5) * this.cellM;
        const wz = this.originZ + (r + 0.5) * this.cellM;
        const d2 = (wx - goalXZ.x) * (wx - goalXZ.x) + (wz - goalXZ.z) * (wz - goalXZ.z);
        if (d2 < bestReachD2) {
          bestReachD2 = d2;
          bestReachIdx = idx;
        }
      }
      if (bestReachIdx === startIdx) {
        return [{ x: startXZ.x, z: startXZ.z }];
      }
      targetTraceIdx = bestReachIdx;
    }

    const rawPts = [];
    let cur = targetTraceIdx;
    while (cur !== -1) {
      const r = Math.floor(cur / cols);
      const c = cur - r * cols;
      rawPts.push(this._cellToWorld(c, r));
      cur = parent[cur];
    }
    rawPts.reverse();
    rawPts[0] = { x: startXZ.x, z: startXZ.z };
    if (found && this.isPointClear(goalXZ.x, goalXZ.z, HUMAN_RADIUS_M, dynamicObbs)) {
      rawPts[rawPts.length - 1] = { x: goalXZ.x, z: goalXZ.z };
    }

    // String-pulling smoothing verified against exact OBBs & walls
    const smooth = [rawPts[0]];
    let anchor = 0;
    while (anchor < rawPts.length - 1) {
      let furthest = anchor + 1;
      for (let probe = rawPts.length - 1; probe > anchor + 1; probe--) {
        if (this.hasLineOfSight(rawPts[anchor].x, rawPts[anchor].z, rawPts[probe].x, rawPts[probe].z, HUMAN_RADIUS_M + 0.08, dynamicObbs)) {
          furthest = probe;
          break;
        }
      }
      smooth.push(rawPts[furthest]);
      anchor = furthest;
    }
    return smooth;
  }
}

// ==========================================================================
// ĐỘNG CƠ MÔ PHỎNG ĐOÀN NGƯỜI DI CHUYỂN (CrowdFlowEngine)
// ==========================================================================
export class CrowdFlowEngine {
  constructor(store, scene3d) {
    this.store = store;
    this.scene3d = scene3d;
    this.groups = [];
    this.agents = [];
    this.crowdPins = [];
    this.crowdPinsByLevel = new Map();
    this.pinStats = new Map();
    this.worldByLevel = new Map();
    this._agentBucketsByLv = new Map();
    this._activeAgentBuckets = [];
  }

  getCrowdPins(levelId = null) {
    if (levelId) {
      return this.crowdPinsByLevel.get(levelId) || [];
    }
    return this.crowdPins;
  }

  reset() {
    this._clear3DVisuals();
    this.groups = [];
    this.agents = [];
    this.crowdPins = [];
    this.crowdPinsByLevel.clear();
    this.pinStats.clear();
    this.worldByLevel.clear();
    this._agentBucketsByLv.clear();
    this._activeAgentBuckets.length = 0;
  }

  _insertAgentSpatialCell(a, x, z) {
    let lvMap = this._agentBucketsByLv.get(a.levelId);
    if (!lvMap) {
      lvMap = new Map();
      this._agentBucketsByLv.set(a.levelId, lvMap);
    }
    const cx = Math.floor(x * 0.5);
    const cz = Math.floor(z * 0.5);
    const key = ((cx + 32768) << 16) | ((cz + 32768) & 0xFFFF);
    let bucket = lvMap.get(key);
    if (!bucket) {
      bucket = [];
      lvMap.set(key, bucket);
    }
    if (bucket.length === 0) {
      this._activeAgentBuckets.push(bucket);
    }
    bucket.push(a);
  }

  _rebuildAgentSpatialBuckets() {
    const active = this._activeAgentBuckets;
    for (let i = 0; i < active.length; i++) {
      active[i].length = 0;
    }
    active.length = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      a._agentIdx = i;
      if (!a.spawned) continue;
      this._insertAgentSpatialCell(a, a.x, a.z);
    }
  }

  _getWorld(levelId = 'lv-1') {
    const cached = this.worldByLevel.get(levelId);
    const curSlabSum = computeLevelSlabChecksum(this.store.factory, levelId);
    if (!cached || cached.slabChecksum !== curSlabSum) {
      this.worldByLevel.set(levelId, new PedestrianWorld(this.store.factory, levelId, 0.34));
    }
    return this.worldByLevel.get(levelId);
  }

  build(activeLinesSet = null) {
    this.reset();
    const fac = this.store.factory;
    if (!fac) return;

    // Ensure crowd routing is synced with placed Crowd Groups & Waypoint Pins
    fac.crowdRouting = buildCrowdRoutingFromScene(fac, fac.crowdRouting || null, false);
    const chains = extractCrowdFlowChains(fac.crowdRouting);

    const allParts = (fac.parts || []).filter(p => p && p.id !== '__ghost__' && p.lineId !== 'line-struct');
    const crowdParts = allParts.filter(p => isCrowdGroupPart(p));
    const pinParts = allParts.filter(p => isWaypointPinPart(p));
    this.crowdPins = pinParts.map(pp => ({ ...pp, levelId: pp.levelId || 'lv-1' }));
    this.crowdPinsByLevel.clear();
    for (const pp of pinParts) {
      const pLv = pp.levelId || 'lv-1';
      if (!this.crowdPinsByLevel.has(pLv)) this.crowdPinsByLevel.set(pLv, []);
      this.crowdPinsByLevel.get(pLv).push(pp);
    }
    if (!crowdParts.length) return;

    // Station OP static positions for safe initial spawn clearance
    const stationOps = allParts
      .filter(p => isOpPartContract(p))
      .map(p => ({ id: p.id, levelId: p.levelId || 'lv-1', x: (p.x || 0) * 0.001, z: (p.y || 0) * 0.001 }));

    const vehObbsByLv = new Map();
    for (const vp of allParts.filter(p => isVehicleCapablePart(p))) {
      const lv = vp.levelId || 'lv-1';
      if (!vehObbsByLv.has(lv)) vehObbsByLv.set(lv, []);
      vehObbsByLv.get(lv).push(makePartOBB(vp, 0.05));
    }

    let globalAgentSeq = 0;

    for (let gIdx = 0; gIdx < crowdParts.length; gIdx++) {
      const cp = crowdParts[gIdx];
      const lvId = cp.levelId || 'lv-1';
      const lvPinParts = this.crowdPinsByLevel.get(lvId) || [];
      const realElevMm = this.store.getLevelRealElevationMm ? this.store.getLevelRealElevationMm(lvId) : this.store.getLevelElevationMm(lvId);
      const lvElevM = realElevMm * 0.001;
      const baseY = lvElevM + (cp.z || 0) * 0.001;
      const world = this._getWorld(lvId);
      const lvStationOps = stationOps.filter(s => s.levelId === lvId);
      const lvVehObbs = vehObbsByLv.get(lvId) || [];

      const crowdCode = String(cp.crowdCode || cp.flowLabel || `G${gIdx + 1}`).trim() || `G${gIdx + 1}`;
      const matchedChain = chains.find(ch =>
        ch.actor.partId === cp.id ||
        (!ch.actor.partId && (!ch.actor.levelId || ch.actor.levelId === lvId) && normalizeLabelKey(ch.actor.crowdCode) === normalizeLabelKey(crowdCode))
      );

      const count = Math.max(1, Math.min(120, Math.round(Number(cp.crowdCount ?? matchedChain?.actor?.crowdCount ?? 8) || 8)));
      const baseSpeed = Math.max(0.35, Math.min(3.2, Number(cp.crowdSpeedM_s ?? matchedChain?.actor?.speedM_s ?? 1.15) || 1.15));
      const gapSec = Math.max(0.15, Math.min(15, Number(cp.crowdGapSec ?? matchedChain?.actor?.gapSec ?? 0.85) || 0.85));

      // Resolve branches of waypoint targets strictly scoped by this crowd's levelId
      const resolvedBranches = [];
      const rawBranches = matchedChain?.branches?.length ? matchedChain.branches : [];
      for (const br of rawBranches) {
        const targets = [];
        for (const stepNd of br.steps) {
          if (stepNd.type === 'crowd_return' || normalizeLabelKey(stepNd.pinCode) === 'HOME') {
            targets.push({
              kind: 'home',
              pinId: `HOME:${cp.id}`,
              code: 'HOME',
              x: (cp.x || 0) * 0.001,
              z: (cp.y || 0) * 0.001,
              radiusM: 1.35,
              dwellSec: Math.max(0.4, Number(stepNd.dwellSec ?? 1.5))
            });
            continue;
          }
          const matchedPin = (stepNd.partId ? lvPinParts.find(pp => pp.id === stepNd.partId) : null)
            || lvPinParts.find(pp => matchesPinPattern(stepNd.pinCode, pp.pinCode || pp.flowLabel || ''));
          if (matchedPin) {
            const pCode = String(matchedPin.pinCode || matchedPin.flowLabel || stepNd.pinCode || 'M1').trim();
            const radM = Math.max(0.45, Math.min(15, Number(matchedPin.pinRadiusM ?? stepNd.radiusM ?? 1.5) || 1.5));
            const dwSec = Math.max(0.2, Math.min(300, Number(matchedPin.pinDwellSec ?? stepNd.dwellSec ?? 2.5) || 2.5));
            targets.push({
              kind: 'pin',
              pinId: matchedPin.id,
              levelId: lvId,
              part: matchedPin,
              code: pCode,
              x: (matchedPin.x || 0) * 0.001,
              z: (matchedPin.y || 0) * 0.001,
              radiusM: radM,
              dwellSec: dwSec
            });
            if (!this.pinStats.has(matchedPin.id)) {
              this.pinStats.set(matchedPin.id, {
                pinId: matchedPin.id,
                levelId: lvId,
                code: pCode,
                radiusM: radM,
                presentCount: 0,
                arrivedTotal: 0,
                firstArrivalSec: null,
                lastArrivalSec: null
              });
            }
          }
        }
        if (targets.length) {
          resolvedBranches.push({
            targets,
            loop: Boolean(cp.crowdLoop || matchedChain?.actor?.loop || br.loopEdge)
          });
        }
      }

      const originX = (cp.x || 0) * 0.001;
      const originZ = (cp.y || 0) * 0.001;
      const initYaw = -((cp.rotDeg || 0) * Math.PI) / 180;

      // Sample non-overlapping walkable staging spots for up to 16 visible waiting members;
      // members >= 16 stream smoothly out of the staging entry spot as earlier members depart!
      const visibleAtStart = Math.min(count, 16);
      const spawnSpots = this._sampleWalkableClusterSpots(
        world,
        originX,
        originZ,
        Math.max(visibleAtStart, 4),
        Math.max(1.1, 0.36 * Math.sqrt(visibleAtStart) + 0.35),
        lvVehObbs,
        lvStationOps,
        this.agents.filter(a => a.levelId === lvId)
      );

      // Pre-assign non-overlapping personal standing spots inside each Pin's Google-Maps radius zone!
      const pinSpotAssignments = new Map();
      for (const br of resolvedBranches) {
        for (const tgt of br.targets) {
          if (!pinSpotAssignments.has(tgt.pinId)) {
            const spots = this._samplePinRadiusSpots(world, tgt.x, tgt.z, tgt.radiusM, count, lvStationOps);
            pinSpotAssignments.set(tgt.pinId, spots);
          }
        }
      }

      const grpObj = {
        part: cp,
        id: cp.id,
        code: crowdCode,
        levelId: lvId,
        baseY,
        count,
        baseSpeed,
        gapSec,
        originX,
        originZ,
        hasRoute: resolvedBranches.length > 0,
        arrivedFinalCount: 0,
        departedCount: 0,
        statusText: resolvedBranches.length > 0 ? `Sẵn sàng (${count} người)` : 'Chưa nối Ghim định vị'
      };
      this.groups.push(grpObj);

      // Hide static 3-person design marker while live crowd agents represent the group!
      const designEntry = this.scene3d?.partGroups?.get(cp.id);
      if (designEntry?.group) {
        designEntry.group.visible = false;
      }

      for (let i = 0; i < count; i++) {
        globalAgentSeq += 1;
        const h1 = detHash01(globalAgentSeq * 3.17 + gIdx * 19.3);
        const h2 = detHash01(globalAgentSeq * 7.91 + 11.7);
        const h3 = detHash01(globalAgentSeq * 13.37 + 5.1);

        const branch = resolvedBranches.length ? resolvedBranches[i % resolvedBranches.length] : null;
        const spot = spawnSpots[i % spawnSpots.length] || { x: originX, z: originZ };
        const activeAtT0 = i < visibleAtStart;
        const departSec = i === 0 ? 0.05 : (i * gapSec + (h1 - 0.35) * gapSec * 0.48);

        const agent = {
          id: `crd_${cp.id}_${i + 1}`,
          seq: globalAgentSeq,
          memberIdx: i,
          group: grpObj,
          levelId: lvId,
          spawned: activeAtT0,
          spawnCandidate: spot,
          x: spot.x,
          y: baseY,
          z: spot.z,
          prevX: spot.x,
          prevZ: spot.z,
          yaw: initYaw,
          speedNow: 0,
          personalSpeed: baseSpeed * (0.84 + 0.32 * h2),
          paceFreq: 0.75 + h3 * 0.85,
          pacePhase: h1 * Math.PI * 2,
          stridePhase: h2 * Math.PI * 2,
          hesitateCooldown: 5.5 + h3 * 8.5,
          hesitateRemaining: 0,
          departSec: Math.max(0.02, departSec),
          branch,
          pinSpotAssignments,
          targetIdx: 0,
          waypoints: [],
          wpIdx: 0,
          goalSpot: null,
          state: branch ? 'WAIT_DEPART' : 'NO_ROUTE', // WAIT_DEPART | WALKING | DWELLING | FINISHED | NO_ROUTE
          dwellRemaining: 0,
          insidePinTimer: 0,
          stuckTimer: 0,
          lastProgressCheckX: spot.x,
          lastProgressCheckZ: spot.z,
          yieldingVehicle: false,
          congested: false,
          roleVariant: (i % 6 === 0) ? 'OPR_QC_ENGINEER_01' : 'OPR_OPERATOR_01',
          visual: null
        };
        this.agents.push(agent);
      }
    }

    this._sync3DVisuals();
  }

  _sampleWalkableClusterSpots(world, cx, cz, needed, maxRadiusM, vehObbs, stationOps, existingAgents) {
    const spots = [];
    const golden = 2.399963229728653;
    const maxCandidates = Math.max(80, needed * 14);
    for (let k = 0; k < maxCandidates && spots.length < needed; k++) {
      const r = k === 0 ? 0 : Math.min(maxRadiusM + Math.floor(k / 24) * 0.45, 0.36 * Math.sqrt(k));
      const ang = k * golden;
      const sx = cx + Math.cos(ang) * r;
      const sz = cz + Math.sin(ang) * r;
      if (!world.isPointClear(sx, sz, HUMAN_RADIUS_M + 0.03, vehObbs, stationOps)) continue;
      if (spots.some(p => Math.hypot(p.x - sx, p.z - sz) < HUMAN_PAIR_DIST_M + 0.02)) continue;
      if (existingAgents.some(a => a.spawned && Math.hypot(a.x - sx, a.z - sz) < HUMAN_PAIR_DIST_M + 0.02)) continue;
      spots.push({ x: sx, z: sz });
    }
    if (!spots.length) {
      const pushed = world.pushOutPoint(cx, cz, HUMAN_RADIUS_M + 0.04, vehObbs);
      spots.push(pushed);
    }
    return spots;
  }

  _samplePinRadiusSpots(world, px, pz, radiusM, count, stationOps) {
    const spots = [];
    const usableR = Math.max(0.28, radiusM - HUMAN_RADIUS_M - 0.04);
    const golden = 2.399963229728653;
    // First fill strictly inside the Google-Maps Pin circle (radiusM)
    const maxInCircle = Math.max(64, count * 12);
    for (let k = 0; k < maxInCircle && spots.length < count; k++) {
      const frac = Math.sqrt((k + 0.4) / Math.max(1, Math.min(count, Math.floor((usableR / 0.27) ** 2) || 1)));
      const r = k === 0 ? Math.min(0.18, usableR * 0.35) : Math.min(usableR, frac * usableR);
      // If circle is packed full for very large crowds (e.g. 40 people in R=1.0m), allow gentle concentric overflow rings
      const overflowR = frac > 1.02 ? Math.min(radiusM + 2.4, 0.35 * Math.sqrt(k)) : r;
      const effR = overflowR > usableR && spots.length >= Math.max(1, Math.floor((usableR / 0.32) ** 2)) ? overflowR : r;
      const ang = k * golden + 0.37;
      const sx = px + Math.cos(ang) * effR;
      const sz = pz + Math.sin(ang) * effR;
      if (!world.isPointClear(sx, sz, HUMAN_RADIUS_M + 0.02, null, stationOps)) continue;
      if (spots.some(p => Math.hypot(p.x - sx, p.z - sz) < HUMAN_PAIR_DIST_M)) continue;
      spots.push({ x: sx, z: sz, insideRadius: Math.hypot(sx - px, sz - pz) <= radiusM + 0.05 });
    }
    if (!spots.length) {
      const clean = world.pushOutPoint(px, pz, HUMAN_RADIUS_M + 0.04, null);
      spots.push({ x: clean.x, z: clean.z, insideRadius: true });
    }
    return spots;
  }

  _assignTargetPath(agent, world, dynamicVehObbs) {
    if (!agent.branch || !agent.branch.targets.length) {
      agent.state = 'NO_ROUTE';
      return;
    }
    const tgt = agent.branch.targets[agent.targetIdx];
    if (!tgt) {
      agent.state = 'FINISHED';
      return;
    }
    const spots = agent.pinSpotAssignments.get(tgt.pinId) || [{ x: tgt.x, z: tgt.z }];
    const spot = spots[agent.memberIdx % spots.length] || { x: tgt.x, z: tgt.z };
    agent.goalSpot = { x: spot.x, z: spot.z, pinX: tgt.x, pinZ: tgt.z, radiusM: tgt.radiusM, dwellSec: tgt.dwellSec, pinId: tgt.pinId, code: tgt.code };
    agent.waypoints = world.findPath({ x: agent.x, z: agent.z }, { x: spot.x, z: spot.z }, dynamicVehObbs);
    agent.wpIdx = agent.waypoints.length > 1 ? 1 : 0;
    agent.insidePinTimer = 0;
    agent.stuckTimer = 0;
    agent.lastProgressCheckX = agent.x;
    agent.lastProgressCheckZ = agent.z;
    agent.state = 'WALKING';
  }

  /**
   * Trả về danh sách thực thể người đi bộ theo chuẩn { part: { id, levelId }, curPos: { x, y, z } }
   * để động cơ Xe nâng / AGV (vehicleFlow.js) nhận diện và chủ động phanh / tránh va chạm 2 chiều!
   */
  getVehicleSafetyPedestrians(levelId = null) {
    const out = [];
    for (const a of this.agents) {
      if (!a.spawned) continue;
      if (levelId && a.levelId !== levelId) continue;
      out.push({
        isCrowdAgent: true,
        part: { id: a.id, levelId: a.levelId },
        curPos: { x: a.x, y: a.y, z: a.z }
      });
    }
    return out;
  }

  tick(dt, simTime, stationOperators = [], vehicleFleet = [], skipVisuals = false) {
    if (!this.agents.length || !(dt > 0)) return;

    // Reset live pin occupancy counters before recounting
    for (const st of this.pinStats.values()) {
      st.presentCount = 0;
    }

    // Group dynamic obstacles by level
    const opsByLv = new Map();
    for (const op of stationOperators) {
      if (!op?.curPos) continue;
      const lv = op.part?.levelId || 'lv-1';
      if (!opsByLv.has(lv)) opsByLv.set(lv, []);
      opsByLv.get(lv).push({ x: op.curPos.x, z: op.curPos.z });
    }

    const vehByLv = new Map();
    for (const v of vehicleFleet) {
      const vPos = v?.curPosM || v?.curPos;
      if (!vPos) continue;
      const lv = v.levelId || v.part?.levelId || 'lv-1';
      if (!vehByLv.has(lv)) vehByLv.set(lv, []);
      const yaw = Number(v.yawRad || 0);
      // Forward axis along Math.atan2(dx, dz) -> (sin(yaw), cos(yaw))
      const ux = Math.sin(yaw);
      const uz = Math.cos(yaw);
      const vx = Math.cos(yaw);
      const vz = -Math.sin(yaw);
      const rawL = Math.max(v.part?.l || 1400, v.part?.w || 900) * 0.0005;
      const rawW = Math.min(v.part?.l || 1400, v.part?.w || 900) * 0.0005;
      const hl = Math.max(0.38, rawL * 0.88) + 0.05;
      const hw = Math.max(0.32, rawW * 0.94) + 0.05;
      const isMoving = v.mode === 'manual'
        ? !(v.waitTimer > 0)
        : Boolean(v.flowState && v.flowState !== 'IDLE');
      vehByLv.get(lv).push({
        id: v.part?.id,
        cx: vPos.x,
        cz: vPos.z,
        ux, uz, vx, vz,
        hl, hw,
        moving: isMoving
      });
    }

    // Substep physics (<= 0.04s per substep) so max displacement <= 0.065m — ZERO jumping & ZERO tunneling!
    const nSub = Math.max(1, Math.min(8, Math.ceil(dt / 0.04)));
    const subDt = dt / nSub;

    for (let step = 0; step < nSub; step++) {
      const tNow = simTime - dt + (step + 1) * subDt;
      this._stepSubtick(subDt, tNow, opsByLv, vehByLv);
    }

    // Recompute live group & pin telemetry
    for (const grp of this.groups) {
      grp.departedCount = 0;
      grp.arrivedFinalCount = 0;
    }
    let yieldingAny = 0;
    let congestedAny = 0;

    for (const a of this.agents) {
      if (a.state !== 'WAIT_DEPART' && a.state !== 'NO_ROUTE') {
        a.group.departedCount += 1;
      }
      if (a.state === 'FINISHED') {
        a.group.arrivedFinalCount += 1;
      }
      if (a.yieldingVehicle) yieldingAny += 1;
      if (a.congested) congestedAny += 1;

      if (a.spawned && a.branch) {
        for (const tgt of a.branch.targets) {
          if (tgt.kind !== 'pin') continue;
          if (Math.hypot(a.x - tgt.x, a.z - tgt.z) <= tgt.radiusM + 0.25) {
            const st = this.pinStats.get(tgt.pinId);
            if (st) st.presentCount += 1;
          }
        }
      }
    }

    for (const grp of this.groups) {
      if (!grp.hasRoute) {
        grp.statusText = 'Chưa nối Ghim định vị';
      } else if (grp.arrivedFinalCount >= grp.count) {
        grp.statusText = `Đã tới đích (${grp.count}/${grp.count})`;
      } else if (grp.departedCount === 0) {
        grp.statusText = `Chuẩn bị xuất phát (${grp.count} người)`;
      } else {
        const walkingNow = grp.departedCount - grp.arrivedFinalCount;
        grp.statusText = `Đang đi: ${walkingNow} · Tới đích: ${grp.arrivedFinalCount}/${grp.count}` +
          (yieldingAny > 0 ? ' · Nhường xe' : (congestedAny > 0 ? ' · Giãn nhịp' : ''));
      }
    }

    if (!skipVisuals) {
      this._sync3DVisuals(dt);
    }
  }

  _stepSubtick(subDt, tNow, opsByLv, vehByLv) {
    this._rebuildAgentSpatialBuckets();

    // 1. Spawn overflow members (>= 16) when their departure window opens and staging entry is free
    for (const a of this.agents) {
      if (!a.spawned && tNow >= a.departSec - 0.6) {
        const world = this._getWorld(a.levelId);
        const lvVeh = vehByLv.get(a.levelId) || [];
        const lvOps = opsByLv.get(a.levelId) || [];
        const spot = a.spawnCandidate;
        let crowdClear = true;
        const lvMap = this._agentBucketsByLv.get(a.levelId);
        if (lvMap) {
          const cx0 = Math.floor(spot.x * 0.5);
          const cz0 = Math.floor(spot.z * 0.5);
          for (let dzCell = -1; dzCell <= 1 && crowdClear; dzCell++) {
            const cz = (cz0 + dzCell + 32768) & 0xFFFF;
            for (let dxCell = -1; dxCell <= 1; dxCell++) {
              const b = lvMap.get(((cx0 + dxCell + 32768) << 16) | cz);
              if (!b) continue;
              for (let bi = 0; bi < b.length; bi++) {
                const o = b[bi];
                if (o !== a && o.spawned && Math.hypot(o.x - spot.x, o.z - spot.z) < HUMAN_PAIR_DIST_M) {
                  crowdClear = false;
                  break;
                }
              }
              if (!crowdClear) break;
            }
          }
        }
        if (crowdClear && world.isPointClear(spot.x, spot.z, HUMAN_RADIUS_M, lvVeh, lvOps)) {
          a.x = spot.x;
          a.z = spot.z;
          a.prevX = spot.x;
          a.prevZ = spot.z;
          a.spawned = true;
          this._insertAgentSpatialCell(a, spot.x, spot.z);
        }
      }
    }

    // 2. State transitions & desired velocity step
    for (const a of this.agents) {
      if (!a.spawned) continue;
      a.prevX = a.x;
      a.prevZ = a.z;
      a.yieldingVehicle = false;
      a.congested = false;

      const world = this._getWorld(a.levelId);
      const lvVeh = vehByLv.get(a.levelId) || [];
      const lvOps = opsByLv.get(a.levelId) || [];

      if (a.state === 'WAIT_DEPART') {
        a.speedNow = 0;
        if (tNow >= a.departSec) {
          this._assignTargetPath(a, world, lvVeh);
          a.group.departedCount += 1;
        }
        continue;
      }

      if (a.state === 'DWELLING') {
        a.speedNow = 0;
        a.dwellRemaining -= subDt;
        if (a.dwellRemaining <= 0 && a.branch) {
          const nextIdx = a.targetIdx + 1;
          if (nextIdx < a.branch.targets.length) {
            a.targetIdx = nextIdx;
            this._assignTargetPath(a, world, lvVeh);
          } else if (a.branch.loop) {
            a.targetIdx = 0;
            this._assignTargetPath(a, world, lvVeh);
          } else {
            a.state = 'FINISHED';
          }
        }
        continue;
      }

      if (a.state !== 'WALKING' || !a.goalSpot) {
        a.speedNow = 0;
        continue;
      }

      // Advance intermediate A* waypoints smoothly (including line-of-sight lookahead)
      while (a.wpIdx < a.waypoints.length - 1) {
        const curWp = a.waypoints[a.wpIdx];
        const nextWp = a.waypoints[a.wpIdx + 1];
        const dCur = Math.hypot(curWp.x - a.x, curWp.z - a.z);
        if (dCur <= 0.38 || world.hasLineOfSight(a.x, a.z, nextWp.x, nextWp.z, HUMAN_RADIUS_M + 0.06, lvVeh)) {
          a.wpIdx += 1;
        } else {
          break;
        }
      }

      const wp = a.waypoints[a.wpIdx] || { x: a.goalSpot.x, z: a.goalSpot.z };
      const dx = wp.x - a.x;
      const dz = wp.z - a.z;
      const distWp = Math.hypot(dx, dz);
      const distSpot = Math.hypot(a.goalSpot.x - a.x, a.goalSpot.z - a.z);
      const distPin = Math.hypot(a.goalSpot.pinX - a.x, a.goalSpot.pinZ - a.z);

      if (distPin <= a.goalSpot.radiusM + 0.08) {
        a.insidePinTimer += subDt;
      } else {
        a.insidePinTimer = Math.max(0, a.insidePinTimer - subDt * 0.5);
      }

      // Check Pin Arrival: either reached personal spot inside pin radius, OR inside pin radius & queued behind settled teammates
      if (distSpot <= 0.24 || (distPin <= a.goalSpot.radiusM && a.insidePinTimer >= 1.15)) {
        a.speedNow = 0;
        a.state = 'DWELLING';
        const jitterDwell = (detHash01(a.seq * 5.7 + a.targetIdx * 13.1) - 0.3) * 0.65;
        a.dwellRemaining = Math.max(0.25, a.goalSpot.dwellSec + jitterDwell);

        const pStat = this.pinStats.get(a.goalSpot.pinId);
        if (pStat) {
          pStat.arrivedTotal += 1;
          if (pStat.firstArrivalSec === null) pStat.firstArrivalSec = Math.round(tNow * 100) / 100;
          pStat.lastArrivalSec = Math.round(tNow * 100) / 100;
        }
        continue;
      }

      if (distWp < 1e-4) {
        a.speedNow = 0;
        continue;
      }

      const tx = dx / distWp;
      const tz = dz / distWp;
      // Right-hand side normal in XZ (+X right, +Z down/front): right of (tx, tz) is (-tz, tx)
      const rx = -tz;
      const rz = tx;

      // Natural micro-hesitation timer (realistic occasional brief pause / look-around)
      if (a.hesitateRemaining > 0) {
        a.hesitateRemaining -= subDt;
      } else {
        a.hesitateCooldown -= subDt;
        if (a.hesitateCooldown <= 0) {
          a.hesitateRemaining = 0.32 + detHash01(a.seq * 17.3 + Math.floor(tNow)) * 0.48;
          a.hesitateCooldown = 8.5 + detHash01(a.seq * 23.1 + Math.floor(tNow)) * 10.5;
        }
      }

      // Check vehicle proximity ahead -> pedestrian yields cleanly to moving AGV / Forklift
      let vehFactor = 1.0;
      for (const vObb of lvVeh) {
        const vdx = vObb.cx - a.x;
        const vdz = vObb.cz - a.z;
        const centerDist = Math.hypot(vdx, vdz);
        const boundR = Math.hypot(vObb.hl, vObb.hw);
        if (centerDist <= boundR + 1.45) {
          const fwdDot = (vdx * tx + vdz * tz) / (centerDist || 1);
          if (circleOverlapsOBB2D(a.x + tx * 0.55, a.z + tz * 0.55, HUMAN_RADIUS_M + 0.35, vObb) || (vObb.moving && fwdDot > 0.25 && centerDist <= boundR + 1.15)) {
            vehFactor = 0.0;
            a.yieldingVehicle = true;
            break;
          }
        }
      }

      // Check ahead queueing / bottleneck congestion with other pedestrians (2m x 2m spatial bucket) & station OPs
      let queueFactor = 1.0;
      let sidestepBias = 0;
      const lvMapQ = this._agentBucketsByLv.get(a.levelId);
      if (lvMapQ) {
        const qcx0 = Math.floor(a.x * 0.5);
        const qcz0 = Math.floor(a.z * 0.5);
        for (let dzCell = -1; dzCell <= 1; dzCell++) {
          const cz = (qcz0 + dzCell + 32768) & 0xFFFF;
          for (let dxCell = -1; dxCell <= 1; dxCell++) {
            const b = lvMapQ.get(((qcx0 + dxCell + 32768) << 16) | cz);
            if (!b) continue;
            for (let bi = 0; bi < b.length; bi++) {
              const o = b[bi];
              if (o === a || !o.spawned) continue;
              const odx = o.x - a.x;
              const odz = o.z - a.z;
              const d = Math.hypot(odx, odz);
              if (d > 1.30 || d < 1e-5) continue;
              const fwd = (odx * tx + odz * tz) / d;
              if (fwd > 0.52) {
                const lat = odx * rx + odz * rz;
                if (Math.abs(lat) < 0.54) {
                  // Trailing person slows down smoothly behind person ahead
                  const allowOvertake = o.state === 'DWELLING' || o.state === 'FINISHED';
                  if (allowOvertake) {
                    sidestepBias += (lat >= 0 ? -0.45 : 0.45);
                    queueFactor = Math.min(queueFactor, 0.72);
                  } else {
                    const f = Math.max(0.06, Math.min(1.0, (d - HUMAN_PAIR_DIST_M - 0.04) / 0.72));
                    queueFactor = Math.min(queueFactor, f);
                    sidestepBias += (lat >= 0 ? -0.24 : 0.24);
                    if (f < 0.55) a.congested = true;
                  }
                }
              }
            }
          }
        }
      }
      for (const sop of lvOps) {
        const odx = sop.x - a.x;
        const odz = sop.z - a.z;
        const d = Math.hypot(odx, odz);
        if (d < 1.15 && d > 1e-5) {
          const fwd = (odx * tx + odz * tz) / d;
          if (fwd > 0.35) {
            const lat = odx * rx + odz * rz;
            sidestepBias += (lat >= 0 ? -0.52 : 0.52);
          }
        }
      }

      const paceMod = 0.90 + 0.14 * Math.sin(tNow * a.paceFreq + a.pacePhase);
      const hesitateMod = a.hesitateRemaining > 0 ? 0.22 : 1.0;
      const arriveBrake = distSpot < 0.55 ? Math.max(0.32, distSpot / 0.55) : 1.0;
      const targetSpeed = a.personalSpeed * paceMod * hesitateMod * vehFactor * queueFactor * arriveBrake;

      // Smooth acceleration / deceleration (no sudden velocity jump)
      const maxAccel = targetSpeed < a.speedNow ? 3.6 : 1.9;
      if (a.speedNow < targetSpeed) {
        a.speedNow = Math.min(targetSpeed, a.speedNow + maxAccel * subDt);
      } else {
        a.speedNow = Math.max(targetSpeed, a.speedNow - maxAccel * subDt);
      }

      let moveX = tx;
      let moveZ = tz;
      if (Math.abs(sidestepBias) > 0.02) {
        const clampedBias = Math.max(-0.55, Math.min(0.55, sidestepBias));
        const candX = tx + rx * clampedBias;
        const candZ = tz + rz * clampedBias;
        const cl = Math.hypot(candX, candZ) || 1;
        const testX = a.x + (candX / cl) * 0.26;
        const testZ = a.z + (candZ / cl) * 0.26;
        if (world.isPointClear(testX, testZ, HUMAN_RADIUS_M, lvVeh, lvOps)) {
          moveX = candX / cl;
          moveZ = candZ / cl;
        }
      }

      const stepDist = Math.min(distWp, a.speedNow * subDt, 0.068);
      a.x += moveX * stepDist;
      a.z += moveZ * stepDist;

      if (stepDist > 0.0015) {
        const desiredYaw = Math.atan2(moveX, moveZ);
        let diff = desiredYaw - a.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        a.yaw += Math.max(-6.5 * subDt, Math.min(6.5 * subDt, diff));
        a.stridePhase = (a.stridePhase + stepDist * 7.4) % (Math.PI * 2);
      }

      // Dynamic anti-stuck re-pathing (e.g. if a vehicle parked across corridor)
      a.stuckTimer += subDt;
      if (a.stuckTimer >= 2.4) {
        const prog = Math.hypot(a.x - a.lastProgressCheckX, a.z - a.lastProgressCheckZ);
        a.lastProgressCheckX = a.x;
        a.lastProgressCheckZ = a.z;
        a.stuckTimer = 0;
        if (prog < 0.14 && !a.yieldingVehicle) {
          a.waypoints = world.findPath({ x: a.x, z: a.z }, { x: a.goalSpot.x, z: a.goalSpot.z }, lvVeh);
          a.wpIdx = a.waypoints.length > 1 ? 1 : 0;
        }
      }
    }

    // 3. Hard Position-Based Constraint Solver (3 iterations):
    //    Guarantees ZERO human-human overlap, ZERO station-OP collision, ZERO vehicle penetration,
    //    and ZERO wall/machine/conveyor/rack pass-through, with hard per-substep displacement cap!
    for (let iter = 0; iter < 3; iter++) {
      this._rebuildAgentSpatialBuckets();
      // 3a. Human <-> Human pairwise separation via 2m x 2m spatial cell buckets per level (O(N))
      for (let i = 0; i < this.agents.length; i++) {
        const A = this.agents[i];
        if (!A.spawned) continue;
        const lvMap = this._agentBucketsByLv.get(A.levelId);
        if (!lvMap) continue;
        const acx0 = Math.floor(A.x * 0.5);
        const acz0 = Math.floor(A.z * 0.5);
        for (let dzCell = -1; dzCell <= 1; dzCell++) {
          const cz = (acz0 + dzCell + 32768) & 0xFFFF;
          for (let dxCell = -1; dxCell <= 1; dxCell++) {
            const b = lvMap.get(((acx0 + dxCell + 32768) << 16) | cz);
            if (!b) continue;
            for (let bi = 0; bi < b.length; bi++) {
              const B = b[bi];
              const j = B._agentIdx;
              if (j <= i || !B.spawned) continue;
              const dx = B.x - A.x;
              const dz = B.z - A.z;
              const d2 = dx * dx + dz * dz;
              if (d2 >= HUMAN_PAIR_DIST_M * HUMAN_PAIR_DIST_M) continue;
              const d = Math.sqrt(d2);
              let nx = 1, nz = 0;
              if (d > 1e-5) {
                nx = dx / d;
                nz = dz / d;
              } else {
                const ang = (i * 1.7 + j * 2.9);
                nx = Math.cos(ang);
                nz = Math.sin(ang);
              }
              const pen = HUMAN_PAIR_DIST_M - d;
              const aFixed = A.state === 'WAIT_DEPART';
              const bFixed = B.state === 'WAIT_DEPART';
              const wA = aFixed && !bFixed ? 0.15 : (!aFixed && bFixed ? 0.85 : 0.5);
              const wB = 1.0 - wA;
              A.x -= nx * pen * wA;
              A.z -= nz * pen * wA;
              B.x += nx * pen * wB;
              B.z += nz * pen * wB;
            }
          }
        }
      }

      // 3b. Crowd Agent <-> Working Station OP separation (only push crowd agent, never shove station OP!)
      for (const A of this.agents) {
        if (!A.spawned) continue;
        const lvOps = opsByLv.get(A.levelId) || [];
        for (const sop of lvOps) {
          const dx = A.x - sop.x;
          const dz = A.z - sop.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= STATION_OP_BUFFER_M * STATION_OP_BUFFER_M) continue;
          const d = Math.sqrt(d2) || 1e-4;
          const push = STATION_OP_BUFFER_M - d;
          A.x += (dx / d) * push;
          A.z += (dz / d) * push;
        }

        // 3c. Exact OBB & Wall push-out (executed LAST in each iteration so obstacles are 100% impenetrable!)
        const world = this._getWorld(A.levelId);
        const lvVeh = vehByLv.get(A.levelId) || [];
        const clean = world.pushOutPoint(A.x, A.z, HUMAN_RADIUS_M, lvVeh);
        A.x = clean.x;
        A.z = clean.z;
      }
    }

    // 4. Final anti-jump clamp: ensure no constraint push-out ever teleports an agent across an obstacle
    for (const A of this.agents) {
      if (!A.spawned) continue;
      const jdx = A.x - A.prevX;
      const jdz = A.z - A.prevZ;
      const jump = Math.hypot(jdx, jdz);
      if (jump > 0.14) {
        const world = this._getWorld(A.levelId);
        const lvVeh = vehByLv.get(A.levelId) || [];
        if (world.isPointClear(A.prevX, A.prevZ, HUMAN_RADIUS_M - 0.01, lvVeh, null)) {
          const scale = 0.11 / jump;
          const clamped = world.pushOutPoint(A.prevX + jdx * scale, A.prevZ + jdz * scale, HUMAN_RADIUS_M, lvVeh);
          if (Math.hypot(clamped.x - A.prevX, clamped.z - A.prevZ) <= 0.14) {
            A.x = clamped.x;
            A.z = clamped.z;
          } else {
            A.x = A.prevX;
            A.z = A.prevZ;
          }
        }
      }
    }
  }

  // ========================================================================
  // HIỂN THỊ 3D CÁC CÁ NHÂN TRONG ĐOÀN NGƯỜI + CHUYỂN ĐỘNG BƯỚC CHÂN / ĐÁNH TAY
  // ========================================================================
  _isDesignMarkerVisible(part) {
    if (!part) return false;
    if (this.store?.getPartDisplayState) {
      return this.store.getPartDisplayState(part) !== 'hidden';
    }
    const lvId = part.levelId || 'lv-1';
    if (this.store?.getSpatialPointDisplayMode) {
      return this.store.getSpatialPointDisplayMode(lvId, part.x || 0, part.y || 0) !== 'hidden';
    }
    if (this.store?.getLevelDisplayMode) {
      return this.store.getLevelDisplayMode(lvId) !== 'hidden';
    }
    if (this.store?.isLevelShown) {
      return Boolean(this.store.isLevelShown(lvId));
    }
    return true;
  }

  _clear3DVisuals() {
    const s3d = this.scene3d;
    for (const a of this.agents) {
      if (a?.visual?.object) {
        a.visual.object.visible = false;
      }
    }
    if (!s3d) return;
    if (s3d.crowdSimGroup) {
      while (s3d.crowdSimGroup.children.length > 0) {
        s3d.crowdSimGroup.remove(s3d.crowdSimGroup.children[0]);
      }
    }
    // Khôi phục hiển thị khối mẫu tĩnh chỉ cho các tầng / xưởng đang bật hiển thị
    if (s3d.partGroups) {
      for (const entry of s3d.partGroups.values()) {
        if (entry?.part && isCrowdGroupPart(entry.part) && entry.group) {
          entry.group.visible = this._isDesignMarkerVisible(entry.part);
        }
      }
    }
  }

  _sync3DVisuals() {
    const s3d = this.scene3d;
    const THREE = s3d?.THREE;
    if (!s3d || !THREE || !s3d.modelCache) return;

    if (!s3d.crowdSimGroup) {
      s3d.crowdSimGroup = new THREE.Group();
      s3d.crowdSimGroup.name = 'crowd_sim_group';
    }
    const hostScene = s3d.scene || s3d.rootGroup;
    if (hostScene && s3d.crowdSimGroup.parent !== hostScene) {
      hostScene.add(s3d.crowdSimGroup);
    }

    const isWorkshopScope = this.store?.spatialScopeMode === 'workshop';
    const lvVisCache = !isWorkshopScope ? new Map() : null;
    const grpModeCache = new Map();

    for (const a of this.agents) {
      if (!a.spawned) {
        if (a.visual?.object) a.visual.object.visible = false;
        continue;
      }

      if (!a.visual) {
        const assetId = a.roleVariant || 'OPR_OPERATOR_01';
        const url = `./assets/glb/${assetId}.glb`;
        const inst = s3d.modelCache.instantiateFromUrl(
          THREE,
          assetId,
          url,
          { x: 0.51, y: 1.68, z: 0.42 },
          a.group.id,
          false,
          null,
          () => this._sync3DVisuals(),
          ['op_torso', 'op_head', 'op_arm_left', 'op_arm_right', 'op_leg_left', 'op_leg_right']
        );
        if (inst?.object) {
          s3d.crowdSimGroup.add(inst.object);
          a.visual = inst;
          a._lastEffectiveMode = 'full';
        }
      }

      if (!a.visual?.object) continue;
      const obj = a.visual.object;
      let spOff;
      let lvMode;
      if (lvVisCache) {
        let lvEntry = lvVisCache.get(a.levelId);
        if (!lvEntry) {
          const off = this.store.getSpatialPointExplodeOffsetMm
            ? this.store.getSpatialPointExplodeOffsetMm(a.levelId, a.x * 1000, a.z * 1000)
            : { dx: 0, dy: this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(a.levelId) : 0, dz: 0, workshopId: null };
          const mode = this.store.getSpatialPointDisplayMode
            ? this.store.getSpatialPointDisplayMode(a.levelId, a.x * 1000, a.z * 1000)
            : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(a.levelId) : (this.store.isLevelShown(a.levelId) ? 'full' : 'hidden'));
          lvEntry = { spOff: off, lvMode: mode };
          lvVisCache.set(a.levelId, lvEntry);
        }
        spOff = lvEntry.spOff;
        lvMode = lvEntry.lvMode;
      } else {
        spOff = this.store.getSpatialPointExplodeOffsetMm
          ? this.store.getSpatialPointExplodeOffsetMm(a.levelId, a.x * 1000, a.z * 1000)
          : { dx: 0, dy: this.store.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(a.levelId) : 0, dz: 0, workshopId: null };
        lvMode = this.store.getSpatialPointDisplayMode
          ? this.store.getSpatialPointDisplayMode(a.levelId, a.x * 1000, a.z * 1000)
          : (this.store.getLevelDisplayMode ? this.store.getLevelDisplayMode(a.levelId) : (this.store.isLevelShown(a.levelId) ? 'full' : 'hidden'));
      }
      let partMode = lvMode;
      if (a.group?.part && this.store.getPartDisplayState) {
        if (grpModeCache.has(a.group.id)) {
          partMode = grpModeCache.get(a.group.id);
        } else {
          partMode = this.store.getPartDisplayState(a.group.part);
          grpModeCache.set(a.group.id, partMode);
        }
      }
      const effectiveMode = (lvMode === 'hidden' || partMode === 'hidden')
        ? 'hidden'
        : ((lvMode === 'ghost' || partMode === 'ghost') ? 'ghost' : 'full');
      obj.userData.levelId = a.levelId;
      obj.userData.workshopId = spOff.workshopId || null;
      obj.userData.baseRealX = a.x;
      obj.userData.baseRealY = a.y;
      obj.userData.baseRealZ = a.z;
      obj.visible = effectiveMode !== 'hidden';
      if (a._lastEffectiveMode !== effectiveMode) {
        if (effectiveMode === 'ghost') {
          s3d._dimGroup?.(obj, 0.22);
        } else {
          s3d._restoreGroupDim?.(obj);
        }
        a._lastEffectiveMode = effectiveMode;
      }
      obj.position.set(a.x + spOff.dx * 0.001, a.y + spOff.dy * 0.001, a.z + spOff.dz * 0.001);
      obj.rotation.y = a.yaw;

      const m = a.visual.movableNodes || {};
      const walkingAmp = a.state === 'WALKING' && a.speedNow > 0.08
        ? Math.min(0.46, 0.14 + a.speedNow * 0.24)
        : 0;
      const swing = walkingAmp > 0 ? Math.sin(a.stridePhase) * walkingAmp : 0;

      if (m.op_leg_left) m.op_leg_left.rotation.x = swing;
      if (m.op_leg_right) m.op_leg_right.rotation.x = -swing;
      if (m.op_arm_left) m.op_arm_left.rotation.x = -swing * 0.68;
      if (m.op_arm_right) m.op_arm_right.rotation.x = swing * 0.68;
      // Subtle natural head scan while dwelling at a Pin
      if (m.op_head) {
        m.op_head.rotation.y = (a.state === 'DWELLING' || a.state === 'FINISHED')
          ? Math.sin(a.pacePhase + (performance?.now?.() || 0) * 0.0012) * 0.22
          : 0;
      }
    }
  }
}
