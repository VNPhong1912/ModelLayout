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
import {
  isStairPart,
  isRailingPart,
  isPartitionPart,
  isPartitionDoorPart,
  getStairGeometryMetrics,
  getBarrierWallSegmentsWorldM,
  getSlabPolys,
  pointInSlab2D,
  slabPolysOverlapOrTouch,
  isDoorPassThroughPart,
  isStaticParkedVehiclePart,
  subtractDoorOpeningsFromWallSegments,
  getTrashChuteFloorFootprintBoxesM
} from '../core/snap.js';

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

export function extractStairConnectors(factory, getLevelElevMm = null) {
  const levels = Array.isArray(factory?.levels) && factory.levels.length
    ? factory.levels
    : [{ id: 'lv-1', elevation: 0, height: 3600 }];
  const elevByLv = new Map();
  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i];
    if (!lv || !lv.id) continue;
    const eMm = typeof getLevelElevMm === 'function'
      ? Number(getLevelElevMm(lv.id))
      : Number(lv.elevation ?? i * 3600);
    elevByLv.set(lv.id, Number.isFinite(eMm) ? eMm : 0);
  }
  const lvElevMm = (id) => {
    const key = id || 'lv-1';
    if (elevByLv.has(key)) return elevByLv.get(key);
    if (typeof getLevelElevMm === 'function') {
      const v = Number(getLevelElevMm(key));
      if (Number.isFinite(v)) return v;
    }
    return 0;
  };

  const defaultLvId = levels[0]?.id || 'lv-1';
  const groundSlabsByLv = new Map();
  const rawSlabsAll = Array.isArray(factory?.slabs) ? factory.slabs : [];
  for (let i = 0; i < rawSlabsAll.length; i++) {
    const s = rawSlabsAll[i];
    if (!s || !(Number(s.w) > 0) || !(Number(s.d) > 0)) continue;
    if ((Number(s.z) || 0) > 350) continue;
    const sLvId = s.levelId || defaultLvId;
    let arr = groundSlabsByLv.get(sLvId);
    if (!arr) {
      arr = [];
      groundSlabsByLv.set(sLvId, arr);
    }
    arr.push(s);
  }

  // Kiểm tra mức độ phủ mặt sàn theo tọa độ mặt bằng (mm):
  // 2 = nằm bên trong hình học sàn (pointInSlab2D), 1 = trong biên lề marginMm, 0 = không phủ
  const levelCoversPointMm = (candLvId, xMm, yMm, marginMm = 800) => {
    const slabs = groundSlabsByLv.get(candLvId);
    if (!slabs || !slabs.length) return 0;
    let nearHit = false;
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      if (pointInSlab2D(xMm, yMm, s)) return 2;
      const sx = Number(s.x) || 0;
      const sy = Number(s.y) || 0;
      const sw = Number(s.w) || 0;
      const sd = Number(s.d) || 0;
      if (
        xMm >= sx - marginMm &&
        xMm <= sx + sw + marginMm &&
        yMm >= sy - marginMm &&
        yMm <= sy + sd + marginMm
      ) {
        nearHit = true;
      }
    }
    return nearHit ? 1 : 0;
  };

  const matchTopLevelId = (targetElevMm, excludeLvId, tolMm = 900, probeXMm = null, probeYMm = null) => {
    const hasProbe =
      probeXMm !== null &&
      probeYMm !== null &&
      Number.isFinite(probeXMm) &&
      Number.isFinite(probeYMm);
    let bestCoverLvId = null;
    let bestCoverRank = 0;
    let bestCoverDiff = Infinity;
    let bestFallbackLvId = null;
    let bestFallbackDiff = Infinity;
    for (const [candLvId, candElevMm] of elevByLv.entries()) {
      if (candLvId === excludeLvId) continue;
      const diff = Math.abs(candElevMm - targetElevMm);
      if (diff > tolMm) continue;
      if (hasProbe) {
        const rank = levelCoversPointMm(candLvId, probeXMm, probeYMm);
        if (rank > 0) {
          if (rank > bestCoverRank || (rank === bestCoverRank && diff < bestCoverDiff)) {
            bestCoverRank = rank;
            bestCoverDiff = diff;
            bestCoverLvId = candLvId;
          }
          continue;
        }
        // Không fallback sang tầng đã có sàn ở vị trí khác không phủ điểm đáp cầu thang
        if (groundSlabsByLv.get(candLvId)?.length) continue;
      }
      if (diff < bestFallbackDiff) {
        bestFallbackDiff = diff;
        bestFallbackLvId = candLvId;
      }
    }
    return bestCoverLvId || bestFallbackLvId;
  };

  const matchGroundedLevelId = (baseElevMm, preferredLvId, tolMm = 350, probeXMm = null, probeYMm = null) => {
    const hasProbe =
      probeXMm !== null &&
      probeYMm !== null &&
      Number.isFinite(probeXMm) &&
      Number.isFinite(probeYMm);
    const prefValid =
      Boolean(preferredLvId && elevByLv.has(preferredLvId)) &&
      Math.abs(elevByLv.get(preferredLvId) - baseElevMm) <= tolMm;
    if (!hasProbe) {
      if (prefValid) return preferredLvId;
      let bestLvId = null;
      let bestDiff = Infinity;
      for (const [candLvId, candElevMm] of elevByLv.entries()) {
        const diff = Math.abs(candElevMm - baseElevMm);
        if (diff <= tolMm && diff < bestDiff) {
          bestDiff = diff;
          bestLvId = candLvId;
        }
      }
      return bestLvId;
    }

    let bestCoverLvId = null;
    let bestCoverRank = 0;
    let bestCoverDiff = Infinity;
    let bestFallbackLvId = null;
    let bestFallbackDiff = Infinity;
    for (const [candLvId, candElevMm] of elevByLv.entries()) {
      const diff = Math.abs(candElevMm - baseElevMm);
      if (diff > tolMm) continue;
      const rank = levelCoversPointMm(candLvId, probeXMm, probeYMm);
      if (rank > 0) {
        if (
          rank > bestCoverRank ||
          (rank === bestCoverRank && (
            (candLvId === preferredLvId && bestCoverLvId !== preferredLvId) ||
            (bestCoverLvId !== preferredLvId && diff < bestCoverDiff)
          ))
        ) {
          bestCoverRank = rank;
          bestCoverDiff = diff;
          bestCoverLvId = candLvId;
        }
      } else if (!(groundSlabsByLv.get(candLvId)?.length) && diff < bestFallbackDiff) {
        bestFallbackDiff = diff;
        bestFallbackLvId = candLvId;
      }
    }
    if (bestCoverLvId) return bestCoverLvId;
    if (prefValid && (preferredLvId === defaultLvId || !(groundSlabsByLv.get(preferredLvId)?.length))) {
      return preferredLvId;
    }
    return bestFallbackLvId;
  };

  const calcPolylineLen3D = (pts) => {
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    }
    return Math.max(0.5, len);
  };

  const flights = [];
  const rawParts = Array.isArray(factory?.parts) ? factory.parts : [];
  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i];
    if (!p || p.id === '__ghost__' || !isStairPart(p)) continue;

    const m = getStairGeometryMetrics(p);
    const partLevelId = p.levelId || 'lv-1';
    const baseElevMm = lvElevMm(partLevelId) + (Number(p.z) || 0);
    const topElevMm = baseElevMm + m.H;

    const cx = (Number(p.x) || 0) * 0.001;
    const cz = (Number(p.y) || 0) * 0.001;
    const r = ((Number(p.rotDeg) || 0) * Math.PI) / 180;
    const ux = Math.cos(r);
    const uz = Math.sin(r);
    const vx = -Math.sin(r);
    const vz = Math.cos(r);
    const toWorldM = (lxMm, lzMm) => ({
      x: cx + (lxMm * 0.001) * ux + (lzMm * 0.001) * vx,
      z: cz + (lxMm * 0.001) * uz + (lzMm * 0.001) * vz
    });

    const bottomPt = toWorldM(m.entryLocal.lx, m.entryLocal.lz);
    const topPt = toWorldM(m.exitLocal.lx, m.exitLocal.lz);
    const botPtMm = { x: bottomPt.x * 1000, y: bottomPt.z * 1000 };
    const topPtMm = { x: topPt.x * 1000, y: topPt.z * 1000 };
    const landingCenterPt = toWorldM(m.landingCenterLocal.lx, m.landingCenterLocal.lz);
    const entryDirWorld = {
      x: m.entryDirLocal.x * ux + m.entryDirLocal.z * vx,
      z: m.entryDirLocal.x * uz + m.entryDirLocal.z * vz
    };
    const exitDirWorld = {
      x: m.exitDirLocal.x * ux + m.exitDirLocal.z * vx,
      z: m.exitDirLocal.x * uz + m.exitDirLocal.z * vz
    };
    const climbPath3D = m.centerlineLocalMm.map(pt => {
      const w = toWorldM(pt.lx, pt.lz);
      return {
        x: w.x,
        y: (baseElevMm + pt.hMm) * 0.001,
        z: w.z
      };
    });
    const widthM = Math.max(0.6, m.fw * 0.001);
    const footprintWidthM = Math.max(widthM, m.W * 0.001);
    const arcLenM = calcPolylineLen3D(climbPath3D);
    const groundedFromLevelId = matchGroundedLevelId(baseElevMm, partLevelId, 350, botPtMm.x, botPtMm.y);

    flights.push({
      id: p.id,
      part: p,
      shape: m.shape,
      supportPartId: p.supportPartId || null,
      partLevelId,
      groundedFromLevelId,
      baseElevMm,
      topElevMm,
      cx,
      cz,
      widthM,
      footprintWidthM,
      lengthM: arcLenM,
      ux,
      uz,
      vx,
      vz,
      entryDirWorld,
      exitDirWorld,
      bottomPt,
      landingCenterPt,
      topPt,
      botPtMm,
      topPtMm,
      climbPath3D,
      isDirectConnector: false
    });
  }

  const normalizeClimbEndpointsY = (pts, fromElevM, toElevM, rawTopElevM) => {
    const out = pts.map(pt => ({ x: pt.x, y: pt.y, z: pt.z }));
    if (!out.length) return out;
    out[0].y = fromElevM;
    for (let k = out.length - 1; k >= 1; k--) {
      if (Math.abs(out[k].y - rawTopElevM) <= 0.025) {
        out[k].y = toElevM;
      } else {
        break;
      }
    }
    out[out.length - 1].y = toElevM;
    return out;
  };

  // Build connected clusters of raised landing / corridor slabs ((Number(s.z) || 0) > 350)
  const rawSlabsForCorridor = Array.isArray(factory?.slabs) ? factory.slabs : [];
  const raisedSlabs = [];
  for (let i = 0; i < rawSlabsForCorridor.length; i++) {
    const s = rawSlabsForCorridor[i];
    if (!s || !(Number(s.w) > 0) || !(Number(s.d) > 0)) continue;
    const zOffMm = Number(s.z) || 0;
    if (zOffMm <= 350) continue;
    const sLvId = s.levelId || 'lv-1';
    const elevMm = lvElevMm(sLvId) + zOffMm;
    const polys = getSlabPolys(s);
    if (!polys.length) continue;
    const x0 = Number(s.x) || 0;
    const y0 = Number(s.y) || 0;
    const x1 = x0 + (Number(s.w) || 0);
    const y1 = y0 + (Number(s.d) || 0);
    raisedSlabs.push({
      slab: s,
      levelId: sLvId,
      elevMm,
      polys,
      x0,
      y0,
      x1,
      y1
    });
  }

  const corridorClusters = [];
  if (raisedSlabs.length > 0) {
    const visitedRs = new Uint8Array(raisedSlabs.length);
    for (let i = 0; i < raisedSlabs.length; i++) {
      if (visitedRs[i]) continue;
      visitedRs[i] = 1;
      const q = [i];
      const members = [];
      let elevSum = 0;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      while (q.length > 0) {
        const curIdx = q.shift();
        const cur = raisedSlabs[curIdx];
        members.push(cur);
        elevSum += cur.elevMm;
        if (cur.x0 < minX) minX = cur.x0;
        if (cur.y0 < minY) minY = cur.y0;
        if (cur.x1 > maxX) maxX = cur.x1;
        if (cur.y1 > maxY) maxY = cur.y1;

        for (let j = 0; j < raisedSlabs.length; j++) {
          if (visitedRs[j]) continue;
          const oth = raisedSlabs[j];
          if (oth.levelId !== cur.levelId) continue;
          if (Math.abs(oth.elevMm - cur.elevMm) > 80) continue;
          const bboxNear =
            Math.max(cur.x0 - oth.x1, oth.x0 - cur.x1) <= 250 &&
            Math.max(cur.y0 - oth.y1, oth.y0 - cur.y1) <= 250;
          if (!bboxNear) continue;
          if (slabPolysOverlapOrTouch(cur.polys, oth.polys, 250).touches) {
            visitedRs[j] = 1;
            q.push(j);
          }
        }
      }

      corridorClusters.push({
        slabs: members,
        elevMm: elevSum / members.length,
        minX,
        minY,
        maxX,
        maxY
      });
    }
  }

  const isMmPointOnCluster = (xMm, yMm, cluster) => {
    for (let k = 0; k < cluster.slabs.length; k++) {
      if (pointInSlab2D(xMm, yMm, cluster.slabs[k].slab)) return true;
    }
    return false;
  };

  const findClusterAnchorMm = (ptM, cluster, tolMm = 1100) => {
    const px = ptM.x * 1000;
    const py = ptM.z * 1000;
    if (isMmPointOnCluster(px, py, cluster)) {
      return { xMm: px, yMm: py, distMm: 0 };
    }
    let bestDist = Infinity;
    let bestX = px;
    let bestY = py;
    const probeRing = (ring, slabRef) => {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const x1 = ring[i][0];
        const y1 = ring[i][1];
        const x2 = ring[(i + 1) % n][0];
        const y2 = ring[(i + 1) % n][1];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len2 = dx * dx + dy * dy;
        let t = 0;
        if (len2 > 1e-6) {
          t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
        }
        const qx = x1 + t * dx;
        const qy = y1 + t * dy;
        const d = Math.hypot(px - qx, py - qy);
        if (d <= tolMm && d < bestDist) {
          const len = Math.sqrt(len2) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          let anchorX = qx;
          let anchorY = qy;
          for (const nudge of [180, 90, -180, -90]) {
            if (pointInSlab2D(qx + nx * nudge, qy + ny * nudge, slabRef)) {
              anchorX = qx + nx * nudge;
              anchorY = qy + ny * nudge;
              break;
            }
          }
          bestDist = d;
          bestX = anchorX;
          bestY = anchorY;
        }
      }
    };

    for (let sIdx = 0; sIdx < cluster.slabs.length; sIdx++) {
      const rs = cluster.slabs[sIdx];
      if (
        px < rs.x0 - tolMm ||
        px > rs.x1 + tolMm ||
        py < rs.y0 - tolMm ||
        py > rs.y1 + tolMm
      ) {
        continue;
      }
      for (let pIdx = 0; pIdx < rs.polys.length; pIdx++) {
        const poly = rs.polys[pIdx];
        probeRing(poly.outer, rs.slab);
        const holes = poly.holes || [];
        for (let hIdx = 0; hIdx < holes.length; hIdx++) {
          probeRing(holes[hIdx], rs.slab);
        }
      }
    }
    return bestDist <= tolMm ? { xMm: bestX, yMm: bestY, distMm: bestDist } : null;
  };

  const routeAcrossCorridorCluster3D = (anchorA, anchorB, cluster) => {
    const elevM = cluster.elevMm * 0.001;
    const isLineClearMm = (ax, ay, bx, by) => {
      const dist = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(2, Math.ceil(dist / 250));
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        if (!isMmPointOnCluster(ax + (bx - ax) * t, ay + (by - ay) * t, cluster)) {
          return false;
        }
      }
      return true;
    };

    if (isLineClearMm(anchorA.xMm, anchorA.yMm, anchorB.xMm, anchorB.yMm)) {
      return [
        { x: anchorA.xMm * 0.001, y: elevM, z: anchorA.yMm * 0.001 },
        { x: anchorB.xMm * 0.001, y: elevM, z: anchorB.yMm * 0.001 }
      ];
    }

    // Coarse 2D A* strictly inside raised corridor cluster for L/T/U-shaped corridors
    const spanX = Math.max(1000, cluster.maxX - cluster.minX);
    const spanY = Math.max(1000, cluster.maxY - cluster.minY);
    const cellMm = Math.max(350, Math.ceil(Math.sqrt((spanX * spanY) / 12000)));
    const cols = Math.max(2, Math.ceil(spanX / cellMm));
    const rows = Math.max(2, Math.ceil(spanY / cellMm));
    const total = cols * rows;
    const walkable = new Uint8Array(total);
    for (let r = 0; r < rows; r++) {
      const cy = cluster.minY + (r + 0.5) * cellMm;
      for (let c = 0; c < cols; c++) {
        const cx = cluster.minX + (c + 0.5) * cellMm;
        if (isMmPointOnCluster(cx, cy, cluster)) {
          walkable[r * cols + c] = 1;
        }
      }
    }

    const snapToWalkableCell = (xMm, yMm) => {
      const c0 = Math.max(0, Math.min(cols - 1, Math.floor((xMm - cluster.minX) / cellMm)));
      const r0 = Math.max(0, Math.min(rows - 1, Math.floor((yMm - cluster.minY) / cellMm)));
      if (walkable[r0 * cols + c0]) return r0 * cols + c0;
      let bestCell = -1;
      let bestD2 = Infinity;
      for (let dr = -4; dr <= 4; dr++) {
        const rr = r0 + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -4; dc <= 4; dc++) {
          const cc = c0 + dc;
          if (cc < 0 || cc >= cols) continue;
          const idx = rr * cols + cc;
          if (!walkable[idx]) continue;
          const cx = cluster.minX + (cc + 0.5) * cellMm;
          const cy = cluster.minY + (rr + 0.5) * cellMm;
          const d2 = (cx - xMm) * (cx - xMm) + (cy - yMm) * (cy - yMm);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestCell = idx;
          }
        }
      }
      return bestCell;
    };

    const startCell = snapToWalkableCell(anchorA.xMm, anchorA.yMm);
    const goalCell = snapToWalkableCell(anchorB.xMm, anchorB.yMm);
    if (startCell < 0 || goalCell < 0) return null;
    if (startCell === goalCell) {
      return [
        { x: anchorA.xMm * 0.001, y: elevM, z: anchorA.yMm * 0.001 },
        { x: anchorB.xMm * 0.001, y: elevM, z: anchorB.yMm * 0.001 }
      ];
    }

    const gCost = new Float32Array(total);
    gCost.fill(Infinity);
    const parent = new Int32Array(total);
    parent.fill(-1);
    const closed = new Uint8Array(total);
    const goalC = goalCell % cols;
    const goalR = (goalCell / cols) | 0;
    gCost[startCell] = 0;
    const open = [startCell];
    const dirs8 = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]
    ];

    let found = false;
    while (open.length > 0) {
      let bestPos = 0;
      let bestF = Infinity;
      for (let i = 0; i < open.length; i++) {
        const u = open[i];
        const uc = u % cols;
        const ur = (u / cols) | 0;
        const f = gCost[u] + Math.hypot(goalC - uc, goalR - ur);
        if (f < bestF) {
          bestF = f;
          bestPos = i;
        }
      }
      const cur = open[bestPos];
      open[bestPos] = open[open.length - 1];
      open.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goalCell) {
        found = true;
        break;
      }
      const cc = cur % cols;
      const cr = (cur / cols) | 0;
      for (let di = 0; di < 8; di++) {
        const [dc, dr, stepW] = dirs8[di];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const ni = nr * cols + nc;
        if (!walkable[ni] || closed[ni]) continue;
        if (dc !== 0 && dr !== 0 && (!walkable[cr * cols + nc] || !walkable[nr * cols + cc])) continue;
        const ng = gCost[cur] + stepW;
        if (ng < gCost[ni]) {
          gCost[ni] = ng;
          parent[ni] = cur;
          open.push(ni);
        }
      }
    }

    if (!found) return null;

    const rawMm = [[anchorB.xMm, anchorB.yMm]];
    let trace = goalCell;
    while (trace !== -1) {
      const tc = trace % cols;
      const tr = (trace / cols) | 0;
      rawMm.push([cluster.minX + (tc + 0.5) * cellMm, cluster.minY + (tr + 0.5) * cellMm]);
      trace = parent[trace];
    }
    rawMm.push([anchorA.xMm, anchorA.yMm]);
    rawMm.reverse();

    // String-pull line-of-sight simplification across the corridor deck
    const simplified = [rawMm[0]];
    let curI = 0;
    while (curI < rawMm.length - 1) {
      let nextI = curI + 1;
      for (let j = rawMm.length - 1; j > curI + 1; j--) {
        if (isLineClearMm(rawMm[curI][0], rawMm[curI][1], rawMm[j][0], rawMm[j][1])) {
          nextI = j;
          break;
        }
      }
      simplified.push(rawMm[nextI]);
      curI = nextI;
    }

    return simplified.map(([xm, ym]) => ({
      x: xm * 0.001,
      y: elevM,
      z: ym * 0.001
    }));
  };

  const adj = flights.map(() => []);
  if (flights.length >= 2) {
    for (let i = 0; i < flights.length; i++) {
      const A = flights[i];
      for (let j = 0; j < flights.length; j++) {
        if (i === j) continue;
        const B = flights[j];
        if (Math.abs(A.topElevMm - B.baseElevMm) > 350) continue;
        const dTop = Math.hypot(A.topPt.x - B.bottomPt.x, A.topPt.z - B.bottomPt.z);
        const dLand = Math.hypot(A.landingCenterPt.x - B.bottomPt.x, A.landingCenterPt.z - B.bottomPt.z);
        const minGap = Math.min(dTop, dLand);
        const maxGap = Math.max(1.45, (A.widthM + B.widthM) * 0.75);
        if (B.supportPartId === A.id || minGap <= maxGap) {
          adj[i].push({ idx: j, gapM: minGap, viaCorridorElevM: null, corridorPts3D: null });
          continue;
        }

        // Check raised landing / corridor bridge clusters
        let bestCorrEdge = null;
        for (let ci = 0; ci < corridorClusters.length; ci++) {
          const cl = corridorClusters[ci];
          if (Math.abs(A.topElevMm - cl.elevMm) > 350 || Math.abs(B.baseElevMm - cl.elevMm) > 350) {
            continue;
          }
          const ancTop = findClusterAnchorMm(A.topPt, cl, 1100);
          const ancLand = findClusterAnchorMm(A.landingCenterPt, cl, 1100);
          const ancA =
            ancTop && ancLand
              ? (ancTop.distMm <= ancLand.distMm ? ancTop : ancLand)
              : (ancTop || ancLand);
          if (!ancA) continue;
          const ancB = findClusterAnchorMm(B.bottomPt, cl, 1100);
          if (!ancB) continue;

          const corrPts = routeAcrossCorridorCluster3D(ancA, ancB, cl);
          if (!corrPts || corrPts.length < 2) continue;
          const corrLenM = calcPolylineLen3D(corrPts);
          if (!bestCorrEdge || corrLenM < bestCorrEdge.gapM) {
            bestCorrEdge = {
              idx: j,
              gapM: corrLenM,
              viaCorridorElevM: cl.elevMm * 0.001,
              corridorPts3D: corrPts
            };
          }
        }
        if (bestCorrEdge) {
          adj[i].push(bestCorrEdge);
        }
      }
    }
  }

  const links = [];

  // 1. Direct single-flight connectors (grounded within ±350mm of fromLevel and reaching within ±900mm of toLevel)
  for (let i = 0; i < flights.length; i++) {
    const fl = flights[i];
    if (!fl.groundedFromLevelId) continue;
    const fromLevelId = fl.groundedFromLevelId;
    const toLevelId = matchTopLevelId(fl.topElevMm, fromLevelId, 900, fl.topPtMm.x, fl.topPtMm.y);
    if (!toLevelId) continue;
    if (adj[i].length > 0 && Math.abs(fl.topElevMm - lvElevMm(toLevelId)) > 350) {
      continue;
    }

    fl.isDirectConnector = true;
    const fromElevM = lvElevMm(fromLevelId) * 0.001;
    const toElevM = lvElevMm(toLevelId) * 0.001;
    const path3D = normalizeClimbEndpointsY(fl.climbPath3D, fromElevM, toElevM, fl.topElevMm * 0.001);

    links.push({
      id: fl.id,
      flightIds: [fl.id],
      part: fl.part,
      shape: fl.shape,
      fromLevelId,
      toLevelId,
      fromElevM,
      toElevM,
      cx: fl.cx,
      cz: fl.cz,
      lengthM: calcPolylineLen3D(path3D),
      widthM: fl.widthM,
      footprintWidthM: fl.footprintWidthM,
      ux: fl.ux,
      uz: fl.uz,
      vx: fl.vx,
      vz: fl.vz,
      entryDirWorld: fl.entryDirWorld,
      exitDirWorld: fl.exitDirWorld,
      bottomPt: fl.bottomPt,
      landingCenterPt: fl.landingCenterPt,
      topPt: fl.topPt,
      climbPath3D: path3D
    });
  }

  // 2. Chained multi-flight connectors (2 to 6 stacked/connected flights)
  if (flights.length >= 2) {
    for (let startIdx = 0; startIdx < flights.length; startIdx++) {
      const f0 = flights[startIdx];
      if (!f0.groundedFromLevelId || f0.isDirectConnector) continue;
      const fromLevelId = f0.groundedFromLevelId;

      const bestChainByToLv = new Map();
      const queue = [{ indices: [startIdx], edges: [], gapSumM: 0 }];

      while (queue.length > 0) {
        const cur = queue.shift();
        const lastIdx = cur.indices[cur.indices.length - 1];
        const neighbors = adj[lastIdx];
        for (let ni = 0; ni < neighbors.length; ni++) {
          const nbEdge = neighbors[ni];
          const { idx: nxtIdx, gapM } = nbEdge;
          if (cur.indices.includes(nxtIdx)) continue;
          const nextIndices = [...cur.indices, nxtIdx];
          const nextEdges = [...cur.edges, nbEdge];
          const nextGapSum = cur.gapSumM + gapM;
          const nxtFlight = flights[nxtIdx];
          const hitToLv = matchTopLevelId(nxtFlight.topElevMm, fromLevelId, 900, nxtFlight.topPtMm.x, nxtFlight.topPtMm.y);

          if (hitToLv) {
            const topDiffMm = Math.abs(nxtFlight.topElevMm - lvElevMm(hitToLv));
            const isExactTop = topDiffMm <= 350;
            const prev = bestChainByToLv.get(hitToLv);
            const prevExact = prev ? prev.topDiffMm <= 350 : false;
            if (
              !prev ||
              (isExactTop && !prevExact) ||
              (isExactTop === prevExact && (
                nextIndices.length < prev.indices.length ||
                (nextIndices.length === prev.indices.length && nextGapSum < prev.gapSumM - 1e-4)
              ))
            ) {
              bestChainByToLv.set(hitToLv, {
                indices: nextIndices,
                edges: nextEdges,
                gapSumM: nextGapSum,
                topDiffMm
              });
            }
            if (!isExactTop && adj[nxtIdx].length > 0 && nextIndices.length < 6) {
              queue.push({ indices: nextIndices, edges: nextEdges, gapSumM: nextGapSum });
            }
          } else if (nextIndices.length < 6) {
            queue.push({ indices: nextIndices, edges: nextEdges, gapSumM: nextGapSum });
          }
        }
      }

      for (const [toLevelId, winner] of bestChainByToLv.entries()) {
        const chain = winner.indices.map(idx => flights[idx]);
        const chainEdges = winner.edges || [];
        const fk = chain[chain.length - 1];
        const chainIds = chain.map(f => f.id);
        const fromElevM = lvElevMm(fromLevelId) * 0.001;
        const toElevM = lvElevMm(toLevelId) * 0.001;

        const appendDedupPt = (arr, pt) => {
          if (arr.length > 0) {
            const prevPt = arr[arr.length - 1];
            if (Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y, pt.z - prevPt.z) < 0.05) {
              return;
            }
          }
          arr.push(pt);
        };

        const combinedRaw = [];
        for (let ci = 0; ci < chain.length; ci++) {
          const curF = chain[ci];
          const segPts = curF.climbPath3D.map(pt => ({ x: pt.x, y: pt.y, z: pt.z }));
          const inEdge = ci > 0 ? chainEdges[ci - 1] : null;
          const outEdge = ci < chain.length - 1 ? chainEdges[ci] : null;

          if (inEdge && inEdge.viaCorridorElevM != null && segPts.length > 0) {
            segPts[0].y = inEdge.viaCorridorElevM;
          }

          if (ci < chain.length - 1 && segPts.length >= 2) {
            if (outEdge && outEdge.viaCorridorElevM != null && Array.isArray(outEdge.corridorPts3D)) {
              const rawTopY = curF.topElevMm * 0.001;
              for (let k = segPts.length - 1; k >= 1; k--) {
                if (Math.abs(segPts[k].y - rawTopY) <= 0.03) {
                  segPts[k].y = outEdge.viaCorridorElevM;
                } else {
                  break;
                }
              }
            } else {
              const nxtF = chain[ci + 1];
              const dTop = Math.hypot(curF.topPt.x - nxtF.bottomPt.x, curF.topPt.z - nxtF.bottomPt.z);
              const dLand = Math.hypot(curF.landingCenterPt.x - nxtF.bottomPt.x, curF.landingCenterPt.z - nxtF.bottomPt.z);
              if (dLand + 0.06 < dTop) {
                segPts[segPts.length - 1] = {
                  x: curF.landingCenterPt.x,
                  y: segPts[segPts.length - 1].y,
                  z: curF.landingCenterPt.z
                };
              }
            }
          }

          for (let pi = 0; pi < segPts.length; pi++) {
            appendDedupPt(combinedRaw, segPts[pi]);
          }

          if (outEdge && outEdge.viaCorridorElevM != null && Array.isArray(outEdge.corridorPts3D)) {
            for (let cpi = 0; cpi < outEdge.corridorPts3D.length; cpi++) {
              const cp = outEdge.corridorPts3D[cpi];
              appendDedupPt(combinedRaw, {
                x: cp.x,
                y: outEdge.viaCorridorElevM,
                z: cp.z
              });
            }
          }
        }

        const path3D = normalizeClimbEndpointsY(combinedRaw, fromElevM, toElevM, fk.topElevMm * 0.001);
        let sumCx = 0;
        let sumCz = 0;
        let minW = Infinity;
        let maxFootW = 0;
        for (let ci = 0; ci < chain.length; ci++) {
          sumCx += chain[ci].cx;
          sumCz += chain[ci].cz;
          if (chain[ci].widthM < minW) minW = chain[ci].widthM;
          if (chain[ci].footprintWidthM > maxFootW) maxFootW = chain[ci].footprintWidthM;
        }

        links.push({
          id: chainIds.join('+'),
          flightIds: chainIds,
          part: f0.part,
          shape: 'stairs_chain',
          fromLevelId,
          toLevelId,
          fromElevM,
          toElevM,
          cx: sumCx / chain.length,
          cz: sumCz / chain.length,
          lengthM: calcPolylineLen3D(path3D),
          widthM: Number.isFinite(minW) ? minW : f0.widthM,
          footprintWidthM: Math.max(maxFootW, f0.footprintWidthM),
          ux: f0.ux,
          uz: f0.uz,
          vx: f0.vx,
          vz: f0.vz,
          entryDirWorld: f0.entryDirWorld,
          exitDirWorld: fk.exitDirWorld,
          bottomPt: f0.bottomPt,
          landingCenterPt: fk.landingCenterPt,
          topPt: fk.topPt,
          climbPath3D: path3D
        });
      }
    }
  }

  return links;
}

export function findStairHopSequence(stairLinks, startLvId, goalLvId, startPosXZ = null) {
  const fromLv = startLvId || 'lv-1';
  const toLv = goalLvId || 'lv-1';
  if (fromLv === toLv) return [];
  if (!Array.isArray(stairLinks) || !stairLinks.length) return null;

  const adj = new Map();
  const pushEdge = (srcLv, edge) => {
    let arr = adj.get(srcLv);
    if (!arr) {
      arr = [];
      adj.set(srcLv, arr);
    }
    arr.push(edge);
  };

  for (let i = 0; i < stairLinks.length; i++) {
    const lk = stairLinks[i];
    const upPath3D = Array.isArray(lk.climbPath3D) && lk.climbPath3D.length >= 2
      ? lk.climbPath3D.map(pt => ({ x: pt.x, y: pt.y, z: pt.z }))
      : [
          { x: lk.bottomPt.x, y: lk.fromElevM, z: lk.bottomPt.z },
          { x: lk.topPt.x, y: lk.toElevM, z: lk.topPt.z }
        ];
    const downPath3D = [...upPath3D].reverse();

    const upInX = lk.entryDirWorld?.x ?? lk.ux;
    const upInZ = lk.entryDirWorld?.z ?? lk.uz;
    const upOutX = lk.exitDirWorld?.x ?? lk.ux;
    const upOutZ = lk.exitDirWorld?.z ?? lk.uz;

    const downInX = -upOutX;
    const downInZ = -upOutZ;
    const downOutX = -upInX;
    const downOutZ = -upInZ;

    pushEdge(lk.fromLevelId, {
      stairId: lk.id,
      flightIds: lk.flightIds || [lk.id],
      shape: lk.shape,
      direction: 'up',
      fromLevelId: lk.fromLevelId,
      toLevelId: lk.toLevelId,
      startElevM: lk.fromElevM,
      endElevM: lk.toElevM,
      entryPt: lk.bottomPt,
      exitPt: lk.topPt,
      entryDirX: upInX,
      entryDirZ: upInZ,
      exitDirX: upOutX,
      exitDirZ: upOutZ,
      vx: -upInZ,
      vz: upInX,
      exitLatX: -upOutZ,
      exitLatZ: upOutX,
      widthM: lk.widthM,
      lengthM: lk.lengthM,
      climbPath3D: upPath3D
    });
    pushEdge(lk.toLevelId, {
      stairId: lk.id,
      flightIds: lk.flightIds || [lk.id],
      shape: lk.shape,
      direction: 'down',
      fromLevelId: lk.toLevelId,
      toLevelId: lk.fromLevelId,
      startElevM: lk.toElevM,
      endElevM: lk.fromElevM,
      entryPt: lk.topPt,
      exitPt: lk.bottomPt,
      entryDirX: downInX,
      entryDirZ: downInZ,
      exitDirX: downOutX,
      exitDirZ: downOutZ,
      vx: -downInZ,
      vz: downInX,
      exitLatX: -downOutZ,
      exitLatZ: downOutX,
      widthM: lk.widthM,
      lengthM: lk.lengthM,
      climbPath3D: downPath3D
    });
  }

  // BFS by minimum floor hops, breaking ties by minimum horizontal walk distance to stair entry
  const bestByLv = new Map();
  bestByLv.set(fromLv, { hops: [], costM: 0, posXZ: startPosXZ });
  const queue = [fromLv];

  while (queue.length > 0) {
    const curLv = queue.shift();
    const curState = bestByLv.get(curLv);
    const edges = adj.get(curLv) || [];
    for (let i = 0; i < edges.length; i++) {
      const ed = edges[i];
      const walkM = curState.posXZ
        ? Math.hypot(ed.entryPt.x - curState.posXZ.x, ed.entryPt.z - curState.posXZ.z)
        : 0;
      const nextHopsLen = curState.hops.length + 1;
      const nextCostM = curState.costM + walkM + ed.lengthM;
      const prevBest = bestByLv.get(ed.toLevelId);
      if (
        !prevBest ||
        nextHopsLen < prevBest.hops.length ||
        (nextHopsLen === prevBest.hops.length && nextCostM < prevBest.costM - 1e-4)
      ) {
        bestByLv.set(ed.toLevelId, {
          hops: [...curState.hops, ed],
          costM: nextCostM,
          posXZ: ed.exitPt
        });
        if (ed.toLevelId !== toLv && !queue.includes(ed.toLevelId)) {
          queue.push(ed.toLevelId);
        }
      }
    }
  }

  const res = bestByLv.get(toLv);
  return res ? res.hops : null;
}

export function buildCrowdRoutingFromScene(factory, prevRaw = null, force = false) {
  const parts = (factory?.parts || []).filter(p => p && p.id !== '__ghost__' && p.lineId !== 'line-struct');
  const crowdParts = parts
    .filter(p => isCrowdGroupPart(p))
    .sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));
  const pinParts = parts
    .filter(p => isWaypointPinPart(p))
    .sort((a, b) => (a.createdOrder ?? 0) - (b.createdOrder ?? 0));
  const stairLinks = extractStairConnectors(factory);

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

    // Nhóm các Ghim định vị theo từng tầng (levelId); chỉ nối xuyên tầng khi tầng đích chưa có Đoàn người riêng và có Cầu thang nối thông!
    const pinsByLv = new Map();
    for (const pn of pinNodes) {
      const lv = pn.levelId || 'lv-1';
      if (!pinsByLv.has(lv)) pinsByLv.set(lv, []);
      pinsByLv.get(lv).push(pn);
    }

    const actorLevels = new Set(actorNodes.map(a => a.levelId || 'lv-1'));
    const crossOwnerByLv = new Map();
    if (stairLinks.length > 0) {
      for (const pinLv of pinsByLv.keys()) {
        if (actorLevels.has(pinLv)) continue;
        let bestActor = null;
        let bestHops = Infinity;
        for (const ac of actorNodes) {
          const hops = findStairHopSequence(stairLinks, ac.levelId || 'lv-1', pinLv);
          if (hops && hops.length < bestHops) {
            bestHops = hops.length;
            bestActor = ac;
          }
        }
        if (bestActor) {
          crossOwnerByLv.set(pinLv, { actorId: bestActor.id, hopCount: bestHops });
        }
      }
    }

    const wiredPinLvs = new Set();
    for (const ac of actorNodes) {
      const acLv = ac.levelId || 'lv-1';
      const chainPins = [...(pinsByLv.get(acLv) || [])];
      if (chainPins.length) wiredPinLvs.add(acLv);

      const claimedCross = [];
      for (const [pinLv, owner] of crossOwnerByLv.entries()) {
        if (owner.actorId === ac.id) {
          claimedCross.push({ pinLv, hopCount: owner.hopCount, pins: pinsByLv.get(pinLv) || [] });
          wiredPinLvs.add(pinLv);
        }
      }
      claimedCross.sort((a, b) => a.hopCount - b.hopCount);
      for (const grp of claimedCross) {
        for (const pn of grp.pins) chainPins.push(pn);
      }

      if (chainPins.length) {
        edges.push({ id: `ce-${ei++}`, from: ac.id, fromPort: 'right', to: chainPins[0].id, toPort: 'left', branch: 'ok' });
        for (let i = 0; i < chainPins.length - 1; i++) {
          edges.push({ id: `ce-${ei++}`, from: chainPins[i].id, fromPort: 'right', to: chainPins[i + 1].id, toPort: 'left', branch: 'ok' });
        }
      }
    }

    for (const [pinLv, lvPins] of pinsByLv.entries()) {
      if (wiredPinLvs.has(pinLv)) continue;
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

  // Bind or create crowd_pin nodes (supports cross-floor pin resolution & stair-connected auto-chaining)
  for (const pp of pinParts) {
    if (nodes.some(n => n.type === 'crowd_pin' && n.partId === pp.id)) continue;
    const ppLvId = pp.levelId || 'lv-1';
    const code = String(pp.pinCode || pp.flowLabel || 'M1').trim();
    const unlinked =
      nodes.find(n =>
        n.type === 'crowd_pin' &&
        !n.partId &&
        (!n.levelId || n.levelId === ppLvId) &&
        (normalizeLabelKey(n.pinCode) === normalizeLabelKey(code) || (allowAutoEdges && normalizeLabelKey(n.pinCode) === 'M1'))
      ) ||
      nodes.find(n =>
        n.type === 'crowd_pin' &&
        !n.partId &&
        normalizeLabelKey(n.pinCode) === normalizeLabelKey(code) &&
        !pinParts.some(other => other.id !== pp.id && (other.levelId || 'lv-1') === (n.levelId || 'lv-1') && normalizeLabelKey(other.pinCode || other.flowLabel || '') === normalizeLabelKey(code))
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
          const sameLvActors = nodes.filter(n => n.type === 'crowd_actor' && resolveNodeLevelId(n) === ppLvId);
          if (sameLvActors.length) {
            for (const ac of sameLvActors) {
              if (!edges.some(e => e.from === ac.id)) {
                edges.push({ id: nextEdgeId(), from: ac.id, fromPort: 'right', to: newPin.id, toPort: 'left', branch: 'ok' });
              }
            }
          } else if (stairLinks.length > 0) {
            // Tầng mới không có Đoàn người riêng nhưng có Cầu thang nối thông từ tầng có Đoàn người -> tự nối tiếp chuỗi Ghim qua cầu thang!
            let bestActor = null;
            let bestHops = Infinity;
            for (const ac of nodes.filter(n => n.type === 'crowd_actor')) {
              const hops = findStairHopSequence(stairLinks, resolveNodeLevelId(ac), ppLvId);
              if (hops && hops.length < bestHops) {
                bestHops = hops.length;
                bestActor = ac;
              }
            }
            if (bestActor) {
              let tailId = bestActor.id;
              const visitedIds = new Set([tailId]);
              while (true) {
                const nextEdge = edges.find(e => e.from === tailId);
                if (!nextEdge || visitedIds.has(nextEdge.to)) break;
                const nextNd = nodes.find(n => n.id === nextEdge.to);
                if (!nextNd || nextNd.type === 'crowd_return') break;
                visitedIds.add(nextNd.id);
                tailId = nextNd.id;
              }
              edges.push({ id: nextEdgeId(), from: tailId, fromPort: 'right', to: newPin.id, toPort: 'left', branch: 'ok' });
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
  // Since Three.js ry = -degToRad(rotDeg), cos(ry) = cos(r), sin(ry) = -sin(r):
  // worldX = cx + lx*cos(r) - lz*sin(r); worldZ = cz + lx*sin(r) + lz*cos(r)
  const r = ((part.rotDeg || 0) * Math.PI) / 180;
  const ux = Math.cos(r);
  const uz = Math.sin(r);
  const vx = -Math.sin(r);
  const vz = Math.cos(r);
  return {
    id: part.id,
    partId: part.id,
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

function isObbExcluded(obb, excludePartIds) {
  if (!excludePartIds || !obb || !(excludePartIds instanceof Set) || excludePartIds.size === 0) {
    return false;
  }
  return Boolean((obb.id && excludePartIds.has(obb.id)) || (obb.partId && excludePartIds.has(obb.partId)));
}

export function isPartSolidForPedestrian(part) {
  if (!part || part.id === '__ghost__') return false;
  const aid = String(part.assetId || '');
  if (isCrowdGroupPart(part) || isWaypointPinPart(part)) return false;
  // Working station OPs are handled as dynamic actors with exact live coordinates
  if (isOpPartContract(part) || part.groupId === 7) return false;
  // Active moving vehicles are dynamic obstacles; static parked vehicles (line-struct / vehMode === 'idle') are solid
  if (isVehicleCapablePart(part) || part.groupId === 2) {
    if (!isStaticParkedVehiclePart(part)) return false;
    return Number(part.z || 0) < 500;
  }
  // Guardrails and office partitions (incl. partition_door) are enforced via exact wallSegments
  if (isRailingPart(part) || isPartitionPart(part)) return false;
  // Pass-through doors/gates, staircases, windows, and trash chutes (handled via floor-clipped OBBs)
  if (
    isDoorPassThroughPart(part) ||
    isStairPart(part) ||
    part.shape === 'window' ||
    part.shape === 'trash_chute'
  ) {
    return false;
  }
  // Tabletop props / monitors / elevated structures placed at z >= 500mm do not create extra floor obstacle boxes
  if (Number(part.z || 0) >= 500) return false;
  // Thin floor mats / plates (< 140mm) are walkable underfoot
  if (Number(part.h || 800) < 140) return false;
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
  let h = 17;
  const levels = factory?.levels;
  if (Array.isArray(levels) && levels.length) {
    for (let i = 0; i < levels.length; i++) {
      const lv = levels[i];
      if (!lv) continue;
      h = (((h * 31) + Math.round(Number(lv.elevation ?? i * 3600) || 0)) | 0);
    }
  }
  if (Array.isArray(slabs) && slabs.length) {
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      if (!s) continue;
      const zMm = Math.round(Number(s.z) || 0);
      if ((s.levelId || 'lv-1') !== levelId && zMm <= 350) continue;
      h = (((h * 31) + Math.round(s.x || 0)) | 0);
      h = (((h * 31) + Math.round(s.y || 0)) | 0);
      h = (((h * 31) + zMm) | 0);
      h = (((h * 31) + Math.round(s.w || 0)) | 0);
      h = (((h * 31) + Math.round(s.d || 0)) | 0);
      const polyCount = Array.isArray(s.polys) ? s.polys.length : 0;
      h = (((h * 31) + polyCount) | 0);
      if (polyCount > 0) {
        const hashRing = (ring) => {
          const n = Array.isArray(ring) ? ring.length : 0;
          h = (((h * 31) + n) | 0);
          for (let vi = 0; vi < n; vi++) {
            const pt = ring[vi];
            if (!pt) continue;
            const vx = Math.round(Number(Array.isArray(pt) ? pt[0] : pt.x) || 0);
            const vy = Math.round(Number(Array.isArray(pt) ? pt[1] : pt.y) || 0);
            h = (((h * 31) + vx) | 0);
            h = (((h * 31) + vy) | 0);
          }
        };
        for (let pi = 0; pi < polyCount; pi++) {
          const pl = s.polys[pi];
          hashRing(pl?.outer);
          const holes = Array.isArray(pl?.holes) ? pl.holes : [];
          h = (((h * 31) + holes.length) | 0);
          for (let hi = 0; hi < holes.length; hi++) {
            hashRing(holes[hi]);
          }
        }
      }
    }
  }
  const parts = factory?.parts;
  if (Array.isArray(parts) && parts.length) {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p || p.id === '__ghost__') continue;
      const sameLv = (p.levelId || 'lv-1') === levelId;
      const isStair = isStairPart(p);
      const isChute = p.shape === 'trash_chute';
      const isBarrier = sameLv && (isRailingPart(p) || isPartitionPart(p));
      const isDoor = sameLv && isDoorPassThroughPart(p);
      const isSolid = sameLv && !isStair && !isChute && !isBarrier && !isDoor && isPartSolidForPedestrian(p);
      if (!isStair && !isChute && !isBarrier && !isDoor && !isSolid) continue;
      const kindCode = isStair
        ? (p.shape === 'stairs_u' ? 3 : p.shape === 'stairs_l' ? 2 : 1)
        : isBarrier
          ? (p.shape === 'railing' ? 4 : p.shape === 'partition_door' ? 6 : 5)
          : isDoor
            ? 7
            : isChute
              ? 8
              : (isStaticParkedVehiclePart(p) ? 10 : 9);
      h = (((h * 31) + kindCode) | 0);
      h = (((h * 31) + Math.round(p.x || 0)) | 0);
      h = (((h * 31) + Math.round(p.y || 0)) | 0);
      h = (((h * 31) + Math.round(p.z || 0)) | 0);
      h = (((h * 31) + Math.round(p.l || 0)) | 0);
      h = (((h * 31) + Math.round(p.w || 0)) | 0);
      h = (((h * 31) + Math.round(p.h || 0)) | 0);
      h = (((h * 31) + Math.round(p.rotDeg || 0)) | 0);
      if (isChute) {
        const chuteKey = `${String(p.chuteStyle || 'inclined_tube')}|${String(p.targetLevelId || '')}|${String(p.levelId || 'lv-1')}`;
        for (let si = 0; si < chuteKey.length; si++) h = (((h * 31) + chuteKey.charCodeAt(si)) | 0);
        h = (((h * 31) + (p.hasCatchBin === false ? 0 : 1)) | 0);
        h = (((h * 31) + Math.round(Number(p.chuteDiameterMm) || 600)) | 0);
        h = (((h * 31) + Math.round(Number(p.dischargeDirDeg) || 0)) | 0);
        const cp = Array.isArray(p.chutePath) ? p.chutePath : null;
        if (cp) {
          h = (((h * 31) + cp.length) | 0);
          for (let ci = 0; ci < cp.length; ci++) {
            const pt = cp[ci];
            if (!pt) continue;
            h = (((h * 31) + Math.round(Number(pt.dx ?? pt.x) || 0)) | 0);
            h = (((h * 31) + Math.round(Number(pt.dy ?? pt.y) || 0)) | 0);
            h = (((h * 31) + Math.round(Number(pt.dz ?? pt.z) || 0)) | 0);
          }
        }
      }
    }
  }
  const paths = factory?.paths;
  if (Array.isArray(paths) && paths.length) {
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i];
      if (!path || (path.levelId || 'lv-1') !== levelId) continue;
      const isAisle = path.kind === 'aisle_5s' || path.kind === 'walkway';
      h = (((h * 31) + (isAisle ? 1 : 2)) | 0);
      h = (((h * 31) + Math.round(Number(path.width) || (isAisle ? 1500 : 220))) | 0);
      const pts = path.points;
      if (Array.isArray(pts)) {
        h = (((h * 31) + pts.length) | 0);
        for (let pi = 0; pi < pts.length; pi++) {
          const pt = pts[pi];
          if (!pt) continue;
          h = (((h * 31) + Math.round(Number(pt.x) || 0)) | 0);
          h = (((h * 31) + Math.round(Number(pt.y) || 0)) | 0);
        }
      }
    }
  }
  const markings = factory?.floorMarkings;
  if (Array.isArray(markings) && markings.length) {
    for (let i = 0; i < markings.length; i++) {
      const m = markings[i];
      if (!m || (m.levelId || 'lv-1') !== levelId) continue;
      if (m.markingType !== 'red_white_keepclear' && m.markingType !== 'red_white_keep_clear' && m.markingType !== 'yellow_black_hazard') continue;
      h = (((h * 31) + Math.round(m.x || 0)) | 0);
      h = (((h * 31) + Math.round(m.y || 0)) | 0);
      h = (((h * 31) + Math.round(m.w || 0)) | 0);
      h = (((h * 31) + Math.round(m.d || 0)) | 0);
    }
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
    this.stairAprons = [];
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
        if (s.hasPolys) {
          if (pointInSlab2D(px * 1000, pz * 1000, s.slabRef)) return true;
        } else {
          return true;
        }
      }
    }
    for (let i = 0; i < this.stairAprons.length; i++) {
      const ap = this.stairAprons[i];
      const dx = px - ap.x;
      const dz = pz - ap.z;
      if (dx * dx + dz * dz <= ap.r * ap.r) {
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
      .filter(s => s && (s.levelId || 'lv-1') === this.levelId && (Number(s.z) || 0) <= 350 && Number(s.w) > 0 && Number(s.d) > 0)
      .map(s => ({
        id: s.id,
        slabRef: s,
        hasPolys: Array.isArray(s.polys) && s.polys.length > 0,
        x0: Number(s.x || 0) * 0.001,
        z0: Number(s.y || 0) * 0.001,
        x1: (Number(s.x || 0) + Number(s.w || 0)) * 0.001,
        z1: (Number(s.y || 0) + Number(s.d || 0)) * 0.001
      }));
    const hasCustomPolyFloor = this.levelSlabs.some(s => s.hasPolys);
    this.enforceSlabBounds = (this.levelId !== 'lv-1' || hasCustomPolyFloor) && this.levelSlabs.length > 0;
    this.stairAprons = [];
    const stairLinks = extractStairConnectors(factory);
    for (let i = 0; i < stairLinks.length; i++) {
      const lk = stairLinks[i];
      const apronR = Math.max(0.95, (lk.footprintWidthM || lk.widthM || 1.2) * 0.65);
      if (lk.fromLevelId === this.levelId) {
        this.stairAprons.push({ x: lk.bottomPt.x, z: lk.bottomPt.z, r: apronR });
      }
      if (lk.toLevelId === this.levelId) {
        this.stairAprons.push({ x: lk.topPt.x, z: lk.topPt.z, r: apronR });
        if (lk.landingCenterPt) {
          this.stairAprons.push({ x: lk.landingCenterPt.x, z: lk.landingCenterPt.z, r: apronR });
        }
      }
    }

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
      for (const ap of this.stairAprons) {
        minX = Math.min(minX, ap.x - 3.5);
        minZ = Math.min(minZ, ap.z - 3.5);
        maxX = Math.max(maxX, ap.x + 3.5);
        maxZ = Math.max(maxZ, ap.z + 3.5);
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

    // Resolve level elevations upfront so wall door cutouts, trash chutes, and barriers share exact world heights
    const elevByLvMm = new Map();
    const facLevels = Array.isArray(factory?.levels) && factory.levels.length
      ? factory.levels
      : [{ id: 'lv-1', elevation: 0 }];
    for (let li = 0; li < facLevels.length; li++) {
      const lv = facLevels[li];
      if (lv && lv.id) {
        elevByLvMm.set(lv.id, Number(lv.elevation ?? li * 3600) || 0);
      }
    }
    const thisLvElevMm = elevByLvMm.get(this.levelId) ?? 0;
    const thisLvElevM = thisLvElevMm * 0.001;

    const rawWallSegs = [];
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
        rawWallSegs.push({ ax, az, bx, bz, halfThk });
      }
    }
    const carvedWallSegs = subtractDoorOpeningsFromWallSegments(rawWallSegs, parts, this.levelId, thisLvElevMm);
    for (let i = 0; i < carvedWallSegs.length; i++) {
      this.wallSegments.push(carvedWallSegs[i]);
    }

    // Inject multi-floor waste chutes (only sections/bins intersecting [thisLvElevM + 0.05, thisLvElevM + 1.90])
    for (const p of factory?.parts || []) {
      if (!p || p.id === '__ghost__' || p.shape !== 'trash_chute') continue;
      const chuteBoxes = getTrashChuteFloorFootprintBoxesM(p, thisLvElevMm, 1.90, factory?.levels);
      for (let bi = 0; bi < chuteBoxes.length; bi++) {
        const box = chuteBoxes[bi];
        const bSpan = Math.hypot(box.hl, box.hw) + 3;
        minX = Math.min(minX, box.cx - bSpan);
        minZ = Math.min(minZ, box.cz - bSpan);
        maxX = Math.max(maxX, box.cx + bSpan);
        maxZ = Math.max(maxZ, box.cz + bSpan);
        this.staticObbs.push(box);
      }
    }

    // Inject architectural guardrails, office partitions (leaving partition_door 0.94m doorway open), and stair side handrails
    for (const p of factory?.parts || []) {
      if (!p || p.id === '__ghost__') continue;
      const pIsStair = isStairPart(p);
      const pIsBarrier = !pIsStair && (p.levelId || 'lv-1') === this.levelId && (isRailingPart(p) || isPartitionPart(p));
      if (!pIsStair && !pIsBarrier) continue;
      const pLvElevMm = elevByLvMm.get(p.levelId || 'lv-1') ?? 0;
      const bSegs = getBarrierWallSegmentsWorldM(p, pLvElevMm);
      for (let si = 0; si < bSegs.length; si++) {
        const seg = bSegs[si];
        if (!(seg.minY < thisLvElevM + 1.55 && seg.maxY > thisLvElevM + 0.12)) continue;
        let ax = seg.x1;
        let az = seg.z1;
        let bx = seg.x2;
        let bz = seg.z2;
        if (seg.isStairRail) {
          const dx = bx - ax;
          const dz = bz - az;
          const len = Math.hypot(dx, dz);
          if (len <= 0.28) continue;
          const ux = dx / len;
          const uz = dz / len;
          ax += ux * 0.12;
          az += uz * 0.12;
          bx -= ux * 0.12;
          bz -= uz * 0.12;
        }
        minX = Math.min(minX, ax - 3, bx - 3);
        minZ = Math.min(minZ, az - 3, bz - 3);
        maxX = Math.max(maxX, ax + 3, bx + 3);
        maxZ = Math.max(maxZ, az + 3, bz + 3);
        this.wallSegments.push({
          ax,
          az,
          bx,
          bz,
          halfThk: seg.isStairRail ? 0.045 : seg.halfThk,
          partId: seg.partId || null
        });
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

    // Ensure 0.94m partition_door openings keep a clean orthogonal A* portal channel across discrete grid cells
    for (const p of parts) {
      if (!isPartitionDoorPart(p) || (Number(p.z) || 0) > 350) continue;
      const pL = Math.max(1100, Number(p.l) || 2400);
      const doorLxMm = -pL * 0.5 + 550;
      const r = ((Number(p.rotDeg) || 0) * Math.PI) / 180;
      const cosR = Math.cos(r);
      const sinR = Math.sin(r);
      const cxM = (Number(p.x) || 0) * 0.001;
      const czM = (Number(p.y) || 0) * 0.001;
      for (const lzMm of [-380, -190, 0, 190, 380]) {
        const wx = cxM + (doorLxMm * cosR - lzMm * sinR) * 0.001;
        const wz = czM + (doorLxMm * sinR + lzMm * cosR) * 0.001;
        const col = Math.floor((wx - this.originX) / this.cellM);
        const row = Math.floor((wz - this.originZ) / this.cellM);
        if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) continue;
        const cellX = this.originX + (col + 0.5) * this.cellM;
        const cellZ = this.originZ + (row + 0.5) * this.cellM;
        if (this.enforceSlabBounds && !this.isOnWalkableSlab(cellX, cellZ, HUMAN_RADIUS_M)) continue;
        if (this.staticObbs.some(obb => circleOverlapsOBB2D(cellX, cellZ, HUMAN_RADIUS_M, obb))) continue;
        if (this.wallSegments.some(ws => ws.partId !== p.id && pushCircleOutOfSegment2D(cellX, cellZ, HUMAN_RADIUS_M, ws))) continue;
        this.blocked[row * this.cols + col] = 0;
      }
    }

    // Carve clean A* doorway portals for pass-through wall doors (door, roller_door, FAC_HIGHSPEED_DOOR_01, FAC_CLEANROOM_DOOR_01)
    for (const p of parts) {
      if (!p || p.id === '__ghost__') continue;
      if (!isDoorPassThroughPart(p) || String(p.assetId || '') === 'CNV_GATE_PASS_01') continue;
      if ((Number(p.z) || 0) >= 500) continue;
      const aid = String(p.assetId || '');
      const isHighSpeed = aid === 'FAC_HIGHSPEED_DOOR_01' || aid === 'FAC_HIGH_SPEED_DOOR_01';
      const defL = isHighSpeed
        ? 3180
        : (p.shape === 'roller_door' ? 3000 : (aid === 'FAC_CLEANROOM_DOOR_01' ? 1200 : 950));
      const defW = isHighSpeed ? 465 : 240;
      const lM = Math.max(0.2, (Number(p.l) || defL) * 0.001);
      const wM = Math.max(0.1, (Number(p.w) || defW) * 0.001);
      const r = ((Number(p.rotDeg) || 0) * Math.PI) / 180;
      const cosR = Math.cos(r);
      const sinR = Math.sin(r);
      const useLocalX = lM >= wM;
      const spanM = useLocalX ? lM : wM;
      const thkM = useLocalX ? wM : lM;
      const openHalfM = Math.max(0.42, spanM * 0.5 - 0.05);
      const tx = useLocalX ? cosR : -sinR;
      const tz = useLocalX ? sinR : cosR;
      const nx = -tz;
      const nz = tx;
      const cxM = (Number(p.x) || 0) * 0.001;
      const czM = (Number(p.y) || 0) * 0.001;

      const normalSpan = Math.max(0.48, thkM * 0.5 + 0.34);
      const nStepM = Math.min(0.16, this.cellM * 0.45);
      const nSteps = Math.max(2, Math.ceil(normalSpan / nStepM));
      const tClearHalf = Math.max(0, openHalfM - HUMAN_RADIUS_M - 0.12);
      const tOffsets = [0];
      if (tClearHalf >= 0.22) {
        const tSteps = Math.max(1, Math.floor(tClearHalf / 0.24));
        for (let ti = 1; ti <= tSteps; ti++) {
          const off = (ti / tSteps) * tClearHalf;
          tOffsets.push(-off, off);
        }
      }
      for (let ti = 0; ti < tOffsets.length; ti++) {
        const tOff = tOffsets[ti];
        for (let ni = -nSteps; ni <= nSteps; ni++) {
          const nOff = (ni / nSteps) * normalSpan;
          const wx = cxM + tx * tOff + nx * nOff;
          const wz = czM + tz * tOff + nz * nOff;
          const col = Math.floor((wx - this.originX) / this.cellM);
          const row = Math.floor((wz - this.originZ) / this.cellM);
          if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) continue;
          const cellX = this.originX + (col + 0.5) * this.cellM;
          const cellZ = this.originZ + (row + 0.5) * this.cellM;
          if (this.enforceSlabBounds && !this.isOnWalkableSlab(cellX, cellZ, HUMAN_RADIUS_M)) continue;
          if (this.staticObbs.some(obb => circleOverlapsOBB2D(cellX, cellZ, HUMAN_RADIUS_M, obb))) continue;
          if (this.wallSegments.some(ws => pushCircleOutOfSegment2D(wx, wz, HUMAN_RADIUS_M, ws))) continue;
          this.blocked[row * this.cols + col] = 0;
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

  isPointClear(wx, wz, radiusM = HUMAN_RADIUS_M, extraObbs = null, stationOps = null, excludePartIds = null) {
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
      if (isObbExcluded(obbs[i], excludePartIds)) continue;
      if (circleOverlapsOBB2D(wx, wz, radiusM, obbs[i])) return false;
    }
    if (extraObbs) {
      for (const vObb of extraObbs) {
        if (isObbExcluded(vObb, excludePartIds)) continue;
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

  pushOutPoint(wx, wz, radiusM = HUMAN_RADIUS_M, vehicleObbs = null, excludePartIds = null) {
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
          if (isObbExcluded(vObb, excludePartIds)) continue;
          const fixed = pushCircleOutOfOBB2D(x, z, radiusM + 0.04, vObb);
          if (fixed) { x = fixed.x; z = fixed.z; }
        }
      }
      const obbKey = useBucket ? (((Math.floor(x * 0.25) + 32768) << 16) | ((Math.floor(z * 0.25) + 32768) & 0xFFFF)) : 0;
      const obbs = useBucket ? (this._obbBuckets.get(obbKey) || []) : this.staticObbs;
      for (let i = 0; i < obbs.length; i++) {
        if (isObbExcluded(obbs[i], excludePartIds)) continue;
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

  hasLineOfSight(ax, az, bx, bz, radiusM = HUMAN_RADIUS_M + 0.06, extraObbs = null, excludePartIds = null) {
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 0.04) return true;
    const steps = Math.max(2, Math.ceil(dist / 0.14));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      if (!this.isPointClear(px, pz, radiusM, extraObbs, null, excludePartIds)) return false;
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

  _nearestWalkableCell(c0, r0, tempBlocked = null, maxRing = 14, tempUnblocked = null) {
    const isBlk = (idx) => Boolean((this.blocked[idx] && !(tempUnblocked && tempUnblocked[idx])) || (tempBlocked && tempBlocked[idx]));
    const idx0 = r0 * this.cols + c0;
    if (!isBlk(idx0)) return { c: c0, r: r0 };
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
          if (isBlk(ni)) continue;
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

  findPath(startXZ, goalXZ, dynamicObbs = null, excludePartIds = null) {
    if (this.hasLineOfSight(startXZ.x, startXZ.z, goalXZ.x, goalXZ.z, HUMAN_RADIUS_M + 0.08, dynamicObbs, excludePartIds)) {
      return [
        { x: startXZ.x, z: startXZ.z },
        { x: goalXZ.x, z: goalXZ.z }
      ];
    }

    let tempBlocked = null;
    if (dynamicObbs && dynamicObbs.length) {
      tempBlocked = new Uint8Array(this.cols * this.rows);
      for (const vObb of dynamicObbs) {
        if (isObbExcluded(vObb, excludePartIds)) continue;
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

    let tempUnblocked = null;
    if (excludePartIds instanceof Set && excludePartIds.size > 0) {
      const navRad = HUMAN_RADIUS_M + 0.07;
      for (let i = 0; i < this.staticObbs.length; i++) {
        const obb = this.staticObbs[i];
        if (!isObbExcluded(obb, excludePartIds)) continue;
        if (!tempUnblocked) tempUnblocked = new Uint8Array(this.cols * this.rows);
        const bound = Math.hypot(obb.hl, obb.hw) + navRad + this.cellM;
        const c0 = Math.max(0, Math.floor((obb.cx - bound - this.originX) / this.cellM));
        const c1 = Math.min(this.cols - 1, Math.ceil((obb.cx + bound - this.originX) / this.cellM));
        const r0 = Math.max(0, Math.floor((obb.cz - bound - this.originZ) / this.cellM));
        const r1 = Math.min(this.rows - 1, Math.ceil((obb.cz + bound - this.originZ) / this.cellM));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const idx = r * this.cols + c;
            if (!this.blocked[idx]) continue;
            const wx = this.originX + (c + 0.5) * this.cellM;
            const wz = this.originZ + (r + 0.5) * this.cellM;
            if (this.isPointClear(wx, wz, navRad, dynamicObbs, null, excludePartIds)) {
              tempUnblocked[idx] = 1;
            }
          }
        }
      }
    }

    const isCellBlocked = (idx) => Boolean(
      (this.blocked[idx] && !(tempUnblocked && tempUnblocked[idx])) ||
      (tempBlocked && tempBlocked[idx])
    );

    const scRaw = this._worldToCell(startXZ.x, startXZ.z);
    const gcRaw = this._worldToCell(goalXZ.x, goalXZ.z);
    const sc = this._nearestWalkableCell(scRaw.c, scRaw.r, tempBlocked, 14, tempUnblocked);
    const gc = this._nearestWalkableCell(gcRaw.c, gcRaw.r, tempBlocked, 14, tempUnblocked);

    const cols = this.cols;
    const rows = this.rows;
    const nCells = cols * rows;
    const startIdx = sc.r * cols + sc.c;
    const goalIdx = gc.r * cols + gc.c;

    if (startIdx === goalIdx) {
      const gPt = this.isPointClear(goalXZ.x, goalXZ.z, HUMAN_RADIUS_M, dynamicObbs, null, excludePartIds)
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
        if (closed[ni] || isCellBlocked(ni)) continue;
        // Prevent diagonal corner cutting adjacent to blocked cells
        if (dc !== 0 && dr !== 0) {
          const adj1 = cr * cols + nc;
          const adj2 = nr * cols + cc;
          if (isCellBlocked(adj1) || isCellBlocked(adj2)) {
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
        return this.findPath(startXZ, goalXZ, null, excludePartIds);
      }
      // Route only up to the nearest reachable cell within the connected walkable floor component (never cut across walls or empty air outside upper-floor slabs!)
      let bestReachIdx = startIdx;
      let bestReachD2 = Infinity;
      for (let idx = 0; idx < nCells; idx++) {
        if (!closed[idx] || isCellBlocked(idx)) continue;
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
    if (found && this.isPointClear(goalXZ.x, goalXZ.z, HUMAN_RADIUS_M, dynamicObbs, null, excludePartIds)) {
      rawPts[rawPts.length - 1] = { x: goalXZ.x, z: goalXZ.z };
    }

    // String-pulling smoothing verified against exact OBBs & walls
    const smooth = [rawPts[0]];
    let anchor = 0;
    while (anchor < rawPts.length - 1) {
      let furthest = anchor + 1;
      for (let probe = rawPts.length - 1; probe > anchor + 1; probe--) {
        if (this.hasLineOfSight(rawPts[anchor].x, rawPts[anchor].z, rawPts[probe].x, rawPts[probe].z, HUMAN_RADIUS_M + 0.08, dynamicObbs, excludePartIds)) {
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
    this.stairLinks = [];
    this.worldByLevel = new Map();
    this._agentBucketsByLv = new Map();
    this._activeAgentBuckets = [];
    this._onCrowdGlbReady = () => this._sync3DVisuals();
  }

  getCrowdPins(levelId = null) {
    if (levelId) {
      return this.crowdPinsByLevel.get(levelId) || [];
    }
    return this.crowdPins;
  }

  _getLevelElevMm(levelId = 'lv-1') {
    const lvKey = levelId || 'lv-1';
    if (this.store?.getLevelRealElevationMm) {
      const v = Number(this.store.getLevelRealElevationMm(lvKey));
      if (Number.isFinite(v)) return v;
    }
    if (this.store?.getLevelElevationMm) {
      const v = Number(this.store.getLevelElevationMm(lvKey));
      if (Number.isFinite(v)) return v;
    }
    const lvObj = (this.store?.factory?.levels || []).find(l => l && l.id === lvKey);
    return Number(lvObj?.elevation) || 0;
  }

  getMetrics() {
    return {
      groupCount: this.groups.length,
      agentCount: this.agents.length,
      stairConnectorCount: this.stairLinks.length,
      groups: this.groups.map(g => ({
        id: g.id,
        code: g.code,
        levelId: g.levelId,
        count: g.count,
        departedCount: g.departedCount,
        arrivedFinalCount: g.arrivedFinalCount,
        hasRoute: g.hasRoute,
        statusText: g.statusText
      })),
      pins: Array.from(this.pinStats.values()).map(p => ({ ...p }))
    };
  }

  reset() {
    this._clear3DVisuals();
    this.groups = [];
    this.agents = [];
    this.crowdPins = [];
    this.crowdPinsByLevel.clear();
    this.pinStats.clear();
    this.stairLinks = [];
    this.worldByLevel.clear();
    this._agentBucketsByLv.clear();
    this._activeAgentBuckets.length = 0;
  }

  rebuild(activeLinesSet = null) {
    return this.build(activeLinesSet);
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
      if (!a.spawned || a.state === 'CLIMBING_STAIRS') continue;
      this._insertAgentSpatialCell(a, a.x, a.z);
    }
  }

  _getWorld(levelId = 'lv-1') {
    if (this._inTickWorldCache) {
      const hit = this._inTickWorldCache.get(levelId);
      if (hit) return hit;
    }
    const cached = this.worldByLevel.get(levelId);
    const curSlabSum = computeLevelSlabChecksum(this.store.factory, levelId);
    if (!cached || cached.slabChecksum !== curSlabSum) {
      this.worldByLevel.set(levelId, new PedestrianWorld(this.store.factory, levelId, 0.34));
    }
    const world = this.worldByLevel.get(levelId);
    if (this._inTickWorldCache) {
      this._inTickWorldCache.set(levelId, world);
    }
    return world;
  }

  build(activeLinesSet = null) {
    this.reset();
    const fac = this.store.factory;
    if (!fac) return;

    this.stairLinks = extractStairConnectors(fac, (id) => this._getLevelElevMm(id));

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
    for (const vp of allParts.filter(p => isVehicleCapablePart(p) && !isStaticParkedVehiclePart(p))) {
      const lv = vp.levelId || 'lv-1';
      if (!vehObbsByLv.has(lv)) vehObbsByLv.set(lv, []);
      vehObbsByLv.get(lv).push(makePartOBB(vp, 0.05));
    }

    let globalAgentSeq = 0;

    for (let gIdx = 0; gIdx < crowdParts.length; gIdx++) {
      const cp = crowdParts[gIdx];
      const lvId = cp.levelId || 'lv-1';
      const lvPinParts = this.crowdPinsByLevel.get(lvId) || [];
      const realElevMm = this._getLevelElevMm(lvId);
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

      // Resolve branches of waypoint targets across same-floor and stair-connected cross-floor pins
      const resolvedBranches = [];
      const rawBranches = matchedChain?.branches?.length ? matchedChain.branches : [];
      for (const br of rawBranches) {
        const targets = [];
        for (const stepNd of br.steps) {
          if (stepNd.type === 'crowd_return' || normalizeLabelKey(stepNd.pinCode) === 'HOME') {
            targets.push({
              kind: 'home',
              pinId: `HOME:${cp.id}`,
              levelId: lvId,
              code: 'HOME',
              x: (cp.x || 0) * 0.001,
              z: (cp.y || 0) * 0.001,
              radiusM: 1.35,
              dwellSec: Math.max(0.4, Number(stepNd.dwellSec ?? 1.5))
            });
            continue;
          }
          const matchedPin =
            (stepNd.partId ? pinParts.find(pp => pp.id === stepNd.partId) : null) ||
            (stepNd.levelId ? (this.crowdPinsByLevel.get(stepNd.levelId) || []).find(pp => matchesPinPattern(stepNd.pinCode, pp.pinCode || pp.flowLabel || '')) : null) ||
            lvPinParts.find(pp => matchesPinPattern(stepNd.pinCode, pp.pinCode || pp.flowLabel || '')) ||
            pinParts.find(pp => findStairHopSequence(this.stairLinks, lvId, pp.levelId || 'lv-1') !== null && matchesPinPattern(stepNd.pinCode, pp.pinCode || pp.flowLabel || '')) ||
            pinParts.find(pp => matchesPinPattern(stepNd.pinCode, pp.pinCode || pp.flowLabel || ''));
          if (matchedPin) {
            const pinLvId = matchedPin.levelId || 'lv-1';
            const pCode = String(matchedPin.pinCode || matchedPin.flowLabel || stepNd.pinCode || 'M1').trim();
            const radM = Math.max(0.45, Math.min(15, Number(matchedPin.pinRadiusM ?? stepNd.radiusM ?? 1.5) || 1.5));
            const dwSec = Math.max(0.2, Math.min(300, Number(matchedPin.pinDwellSec ?? stepNd.dwellSec ?? 2.5) || 2.5));
            targets.push({
              kind: 'pin',
              pinId: matchedPin.id,
              levelId: pinLvId,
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
                levelId: pinLvId,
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

      // Pre-assign non-overlapping personal standing spots inside each Pin's radius zone on its target floor!
      const pinSpotAssignments = new Map();
      for (const br of resolvedBranches) {
        for (const tgt of br.targets) {
          if (!pinSpotAssignments.has(tgt.pinId)) {
            const tgtLv = tgt.levelId || lvId;
            const tgtWorld = this._getWorld(tgtLv);
            const tgtStationOps = stationOps.filter(s => s.levelId === tgtLv);
            const spots = this._samplePinRadiusSpots(tgtWorld, tgt.x, tgt.z, tgt.radiusM, count, tgtStationOps);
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
          stairQueue: null,
          pendingStairHop: null,
          activeStairHop: null,
          climbPolyline: null,
          climbCumLen: null,
          climbTotalM: 0,
          climbProgressM: 0,
          state: branch ? 'WAIT_DEPART' : 'NO_ROUTE', // WAIT_DEPART | WALKING | CLIMBING_STAIRS | DWELLING | FINISHED | NO_ROUTE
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

    const tgtLvId = tgt.levelId || agent.group.levelId || 'lv-1';
    const curWorld = this._getWorld(agent.levelId);

    if (tgtLvId !== agent.levelId) {
      const hops = findStairHopSequence(this.stairLinks, agent.levelId, tgtLvId, { x: agent.x, z: agent.z });
      if (!hops || !hops.length) {
        agent.state = 'NO_ROUTE';
        agent.goalSpot = null;
        agent.speedNow = 0;
        agent.stairQueue = null;
        agent.pendingStairHop = null;
        agent.activeStairHop = null;
        return;
      }
      const hop = hops[0];
      agent.stairQueue = hops.slice(1);
      agent.pendingStairHop = hop;
      agent.activeStairHop = null;

      const maxLane = Math.max(0.08, Math.min(0.32, hop.widthM * 0.5 - HUMAN_RADIUS_M - 0.08));
      const laneLat = (detHash01(agent.seq * 11.31 + 2.7) - 0.5) * 2 * maxLane;
      let entryX = hop.entryPt.x + hop.vx * laneLat;
      let entryZ = hop.entryPt.z + hop.vz * laneLat;
      if (!curWorld.isPointClear(entryX, entryZ, HUMAN_RADIUS_M, dynamicVehObbs, null)) {
        const pushedEntry = curWorld.pushOutPoint(entryX, entryZ, HUMAN_RADIUS_M + 0.02, dynamicVehObbs);
        entryX = pushedEntry.x;
        entryZ = pushedEntry.z;
      }
      const entryRadiusM = Math.max(0.48, Math.min(1.15, hop.widthM * 0.52));
      agent.goalSpot = {
        x: entryX,
        z: entryZ,
        pinX: hop.entryPt.x,
        pinZ: hop.entryPt.z,
        radiusM: entryRadiusM,
        dwellSec: 0,
        pinId: null,
        code: `STAIR:${hop.stairId}`,
        isStairEntry: true,
        laneLat
      };
      agent.waypoints = curWorld.findPath({ x: agent.x, z: agent.z }, { x: entryX, z: entryZ }, dynamicVehObbs);
      agent.wpIdx = agent.waypoints.length > 1 ? 1 : 0;
      agent.insidePinTimer = 0;
      agent.stuckTimer = 0;
      agent.lastProgressCheckX = agent.x;
      agent.lastProgressCheckZ = agent.z;
      agent.state = 'WALKING';
      return;
    }

    agent.stairQueue = null;
    agent.pendingStairHop = null;
    agent.activeStairHop = null;
    const spots = agent.pinSpotAssignments.get(tgt.pinId) || [{ x: tgt.x, z: tgt.z }];
    const spot = spots[agent.memberIdx % spots.length] || { x: tgt.x, z: tgt.z };
    agent.goalSpot = { x: spot.x, z: spot.z, pinX: tgt.x, pinZ: tgt.z, radiusM: tgt.radiusM, dwellSec: tgt.dwellSec, pinId: tgt.pinId, code: tgt.code };
    agent.waypoints = curWorld.findPath({ x: agent.x, z: agent.z }, { x: spot.x, z: spot.z }, dynamicVehObbs);
    agent.wpIdx = agent.waypoints.length > 1 ? 1 : 0;
    agent.insidePinTimer = 0;
    agent.stuckTimer = 0;
    agent.lastProgressCheckX = agent.x;
    agent.lastProgressCheckZ = agent.z;
    agent.state = 'WALKING';
  }

  _beginStairClimb(agent, vehByLv = null) {
    const hop = agent.pendingStairHop;
    if (!hop) {
      agent.state = 'NO_ROUTE';
      return;
    }
    const relEntryX = agent.x - hop.entryPt.x;
    const relEntryZ = agent.z - hop.entryPt.z;
    const rawLat = relEntryX * hop.vx + relEntryZ * hop.vz;
    const laneLat = Number.isFinite(agent.goalSpot?.laneLat) ? agent.goalSpot.laneLat : 0;
    const maxLat = Math.max(0.06, Math.min(0.24, hop.widthM * 0.5 - HUMAN_RADIUS_M - 0.06));
    const latOff = Math.max(-maxLat, Math.min(maxLat, 0.5 * rawLat + 0.5 * laneLat));

    const pathLen = hop.climbPath3D.length;
    const pts = [{ x: agent.x, y: hop.startElevM, z: agent.z }];
    for (let i = 0; i < pathLen; i++) {
      const p = hop.climbPath3D[i];
      let tInX = 0;
      let tInZ = 0;
      for (let k = i - 1; k >= 0; k--) {
        const dx = p.x - hop.climbPath3D[k].x;
        const dz = p.z - hop.climbPath3D[k].z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-4) {
          tInX = dx / d;
          tInZ = dz / d;
          break;
        }
      }
      let tOutX = 0;
      let tOutZ = 0;
      for (let k = i + 1; k < pathLen; k++) {
        const dx = hop.climbPath3D[k].x - p.x;
        const dz = hop.climbPath3D[k].z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 1e-4) {
          tOutX = dx / d;
          tOutZ = dz / d;
          break;
        }
      }
      let tx = tInX + tOutX;
      let tz = tInZ + tOutZ;
      const tNorm = Math.hypot(tx, tz);
      let nx = hop.vx;
      let nz = hop.vz;
      if (tNorm > 1e-4) {
        tx /= tNorm;
        tz /= tNorm;
        nx = -tz;
        nz = tx;
      }
      const px = p.x + nx * latOff;
      const pz = p.z + nz * latOff;
      const prev = pts[pts.length - 1];
      if (Math.hypot(px - prev.x, p.y - prev.y, pz - prev.z) >= 0.03) {
        pts.push({ x: px, y: p.y, z: pz });
      }
    }

    const exitLatX = Number.isFinite(hop.exitLatX) ? hop.exitLatX : hop.vx;
    const exitLatZ = Number.isFinite(hop.exitLatZ) ? hop.exitLatZ : hop.vz;
    const destWorld = this._getWorld(hop.toLevelId);
    const destVeh = vehByLv ? (vehByLv.get(hop.toLevelId) || []) : null;
    const stepOffX = hop.exitPt.x + hop.exitDirX * 0.24 + exitLatX * latOff;
    const stepOffZ = hop.exitPt.z + hop.exitDirZ * 0.24 + exitLatZ * latOff;
    if (destWorld.isPointClear(stepOffX, stepOffZ, HUMAN_RADIUS_M, destVeh, null)) {
      pts.push({ x: stepOffX, y: hop.endElevM, z: stepOffZ });
    }

    if (pts.length < 2) {
      pts.push({
        x: hop.exitPt.x + exitLatX * latOff,
        y: hop.endElevM,
        z: hop.exitPt.z + exitLatZ * latOff
      });
    }

    const cumLen = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const a0 = pts[i - 1];
      const a1 = pts[i];
      total += Math.hypot(a1.x - a0.x, a1.y - a0.y, a1.z - a0.z);
      cumLen.push(total);
    }

    agent.activeStairHop = hop;
    agent.pendingStairHop = null;
    agent.climbPolyline = pts;
    agent.climbCumLen = cumLen;
    agent.climbTotalM = Math.max(0.05, total);
    agent.climbProgressM = 0;
    agent.goalSpot = null;
    agent.waypoints = [];
    agent.wpIdx = 0;
    agent.state = 'CLIMBING_STAIRS';
  }

  /**
   * Trả về danh sách thực thể người đi bộ theo chuẩn { part: { id, levelId }, curPos: { x, y, z } }
   * để động cơ Xe nâng / AGV (vehicleFlow.js) nhận diện và chủ động phanh / tránh va chạm 2 chiều!
   */
  getVehicleSafetyPedestrians(levelId = null) {
    const out = [];
    for (const a of this.agents) {
      if (!a.spawned || a.state === 'CLIMBING_STAIRS') continue;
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
      const lv = op.currentLevelId || op.levelId || op.part?.levelId || 'lv-1';
      if (!opsByLv.has(lv)) opsByLv.set(lv, []);
      opsByLv.get(lv).push({ x: op.curPos.x, z: op.curPos.z });
    }

    const vehByLv = new Map();
    for (const v of vehicleFleet) {
      const vPos = v?.curPosM || v?.curPos;
      if (!vPos) continue;
      const lv = v.currentLevelId || v.levelId || v.part?.levelId || 'lv-1';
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

    this._inTickWorldCache = new Map();
    try {
      for (let step = 0; step < nSub; step++) {
        const tNow = simTime - dt + (step + 1) * subDt;
        this._stepSubtick(subDt, tNow, opsByLv, vehByLv);
      }
    } finally {
      this._inTickWorldCache = null;
    }

    // Recompute live group & pin telemetry
    for (const grp of this.groups) {
      grp.departedCount = 0;
      grp.arrivedFinalCount = 0;
    }
    let yieldingAny = 0;
    let congestedAny = 0;
    let climbingAny = 0;

    for (const a of this.agents) {
      if (a.state !== 'WAIT_DEPART' && a.state !== 'NO_ROUTE') {
        a.group.departedCount += 1;
      }
      if (a.state === 'FINISHED') {
        a.group.arrivedFinalCount += 1;
      }
      if (a.state === 'CLIMBING_STAIRS') climbingAny += 1;
      if (a.yieldingVehicle) yieldingAny += 1;
      if (a.congested) congestedAny += 1;

      if (a.spawned && a.branch && a.state !== 'CLIMBING_STAIRS') {
        for (const tgt of a.branch.targets) {
          if (tgt.kind !== 'pin') continue;
          if ((tgt.levelId || a.group.levelId) !== a.levelId) continue;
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
          (climbingAny > 0 ? ' · Qua cầu thang' : '') +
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
          a.y = a.group.baseY;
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

      if (a.state === 'CLIMBING_STAIRS') {
        const hop = a.activeStairHop;
        const pts = a.climbPolyline;
        const cumLen = a.climbCumLen;
        if (!hop || !pts || pts.length < 2 || !cumLen) {
          a.activeStairHop = null;
          const fallbackWorld = this._getWorld(a.levelId);
          const fallbackVeh = vehByLv.get(a.levelId) || [];
          this._assignTargetPath(a, fallbackWorld, fallbackVeh);
          continue;
        }

        let climbQueueFactor = 1.0;
        for (let oi = 0; oi < this.agents.length; oi++) {
          const o = this.agents[oi];
          if (o === a || !o.spawned || o.state !== 'CLIMBING_STAIRS') continue;
          if (!o.activeStairHop || o.activeStairHop.stairId !== hop.stairId || o.activeStairHop.direction !== hop.direction) continue;
          if (o.climbProgressM <= a.climbProgressM) continue;
          const gapProg = o.climbProgressM - a.climbProgressM;
          if (gapProg > 1.05) continue;
          const d3 = Math.hypot(o.x - a.x, o.y - a.y, o.z - a.z);
          if (d3 < 1.05) {
            const f = Math.max(0.08, Math.min(1.0, (d3 - HUMAN_PAIR_DIST_M) / 0.48));
            climbQueueFactor = Math.min(climbQueueFactor, f);
            if (f < 0.55) a.congested = true;
          }
        }

        const targetSpeed = a.personalSpeed * 0.72 * climbQueueFactor;
        const maxAccel = targetSpeed < a.speedNow ? 3.4 : 1.8;
        if (a.speedNow < targetSpeed) {
          a.speedNow = Math.min(targetSpeed, a.speedNow + maxAccel * subDt);
        } else {
          a.speedNow = Math.max(targetSpeed, a.speedNow - maxAccel * subDt);
        }

        const step3D = Math.min(a.climbTotalM - a.climbProgressM, a.speedNow * subDt, 0.068);
        a.climbProgressM += step3D;

        let segIdx = 0;
        while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < a.climbProgressM) {
          segIdx += 1;
        }
        const segLen = Math.max(1e-6, cumLen[segIdx + 1] - cumLen[segIdx]);
        const t = Math.max(0, Math.min(1, (a.climbProgressM - cumLen[segIdx]) / segLen));
        const p0 = pts[segIdx];
        const p1 = pts[segIdx + 1];
        a.x = p0.x + (p1.x - p0.x) * t;
        a.y = p0.y + (p1.y - p0.y) * t;
        a.z = p0.z + (p1.z - p0.z) * t;

        const hdx = p1.x - p0.x;
        const hdz = p1.z - p0.z;
        if (Math.hypot(hdx, hdz) > 1e-4) {
          const desiredYaw = Math.atan2(hdx, hdz);
          let diff = desiredYaw - a.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          a.yaw += Math.max(-8.5 * subDt, Math.min(8.5 * subDt, diff));
        }
        if (step3D > 0.0012) {
          a.stridePhase = (a.stridePhase + step3D * 7.8) % (Math.PI * 2);
        }

        if (a.climbProgressM >= a.climbTotalM - 1e-4) {
          a.levelId = hop.toLevelId;
          a.y = hop.endElevM;
          const destWorld = this._getWorld(a.levelId);
          const destVeh = vehByLv.get(a.levelId) || [];
          const cleanExit = destWorld.pushOutPoint(a.x, a.z, HUMAN_RADIUS_M, destVeh);
          if (Math.hypot(cleanExit.x - a.x, cleanExit.z - a.z) <= 0.12) {
            a.x = cleanExit.x;
            a.z = cleanExit.z;
          }
          a.prevX = a.x;
          a.prevZ = a.z;
          a.activeStairHop = null;
          a.climbPolyline = null;
          a.climbCumLen = null;
          a.climbTotalM = 0;
          a.climbProgressM = 0;
          this._assignTargetPath(a, destWorld, destVeh);
        }
        continue;
      }

      a.y = a.levelId === a.group.levelId
        ? a.group.baseY
        : this._getLevelElevMm(a.levelId) * 0.001;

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

      if (a.goalSpot.isStairEntry) {
        if (distSpot <= 0.34 || (distPin <= a.goalSpot.radiusM + 0.08 && a.insidePinTimer >= 0.42)) {
          this._beginStairClimb(a, vehByLv);
          continue;
        }
      } else if (distSpot <= 0.24 || (distPin <= a.goalSpot.radiusM && a.insidePinTimer >= 1.15)) {
        // Check Pin Arrival: either reached personal spot inside pin radius, OR inside pin radius & queued behind settled teammates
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
        if (!A.spawned || A.state === 'CLIMBING_STAIRS') continue;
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
              if (j <= i || !B.spawned || B.state === 'CLIMBING_STAIRS') continue;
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
        if (!A.spawned || A.state === 'CLIMBING_STAIRS') continue;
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
      if (!A.spawned || A.state === 'CLIMBING_STAIRS') continue;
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

  _queryLevelVisualState(levelId, xMm, zMm, lvVisCache) {
    const isWorkshopScope = this.store?.spatialScopeMode === 'workshop';
    let cacheKey = null;
    if (lvVisCache) {
      if (isWorkshopScope) {
        const wsId = typeof this.store?.resolveWorkshopIdForPoint === 'function'
          ? this.store.resolveWorkshopIdForPoint(levelId, xMm, zMm)
          : null;
        if (wsId) cacheKey = `${levelId}::${wsId}`;
      } else {
        cacheKey = levelId;
      }
      if (cacheKey) {
        const hit = lvVisCache.get(cacheKey);
        if (hit) return hit;
      }
    }
    const spOff = this.store?.getSpatialPointExplodeOffsetMm
      ? this.store.getSpatialPointExplodeOffsetMm(levelId, xMm, zMm)
      : { dx: 0, dy: this.store?.getLevelExplodeOffsetMm ? this.store.getLevelExplodeOffsetMm(levelId) : 0, dz: 0, workshopId: null };
    const lvMode = this.store?.getSpatialPointDisplayMode
      ? this.store.getSpatialPointDisplayMode(levelId, xMm, zMm)
      : (this.store?.getLevelDisplayMode ? this.store.getLevelDisplayMode(levelId) : (this.store?.isLevelShown ? (this.store.isLevelShown(levelId) ? 'full' : 'hidden') : 'full'));
    const lvEntry = { spOff, lvMode };
    if (lvVisCache && cacheKey) {
      lvVisCache.set(cacheKey, lvEntry);
    }
    return lvEntry;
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
    const lvVisCache = new Map();
    const grpModeCache = new Map();
    const onGlbReady = this._onCrowdGlbReady || (this._onCrowdGlbReady = () => this._sync3DVisuals());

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
          onGlbReady,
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
      let effectiveMode;

      if (a.state === 'CLIMBING_STAIRS' && a.activeStairHop) {
        const hop = a.activeStairHop;
        const frac = a.climbTotalM > 1e-4 ? Math.max(0, Math.min(1, a.climbProgressM / a.climbTotalM)) : 0;
        const stFrom = this._queryLevelVisualState(hop.fromLevelId, a.x * 1000, a.z * 1000, lvVisCache);
        const stTo = this._queryLevelVisualState(hop.toLevelId, a.x * 1000, a.z * 1000, lvVisCache);
        spOff = {
          dx: stFrom.spOff.dx + (stTo.spOff.dx - stFrom.spOff.dx) * frac,
          dy: stFrom.spOff.dy + (stTo.spOff.dy - stFrom.spOff.dy) * frac,
          dz: stFrom.spOff.dz + (stTo.spOff.dz - stFrom.spOff.dz) * frac,
          workshopId: frac < 0.5 ? stFrom.spOff.workshopId : stTo.spOff.workshopId
        };
        if (stFrom.lvMode === 'full' || stTo.lvMode === 'full') {
          effectiveMode = 'full';
        } else if (stFrom.lvMode === 'ghost' || stTo.lvMode === 'ghost') {
          effectiveMode = 'ghost';
        } else {
          effectiveMode = 'hidden';
        }
      } else {
        const curVis = this._queryLevelVisualState(a.levelId, a.x * 1000, a.z * 1000, lvVisCache);
        spOff = curVis.spOff;
        const lvMode = curVis.lvMode;
        if (a.levelId === a.group.levelId) {
          let partMode = lvMode;
          if (a.group?.part && this.store.getPartDisplayState) {
            if (isWorkshopScope) {
              const grpWsKey = spOff.workshopId ? `${a.group.id}::${spOff.workshopId}` : null;
              if (grpWsKey && grpModeCache.has(grpWsKey)) {
                partMode = grpModeCache.get(grpWsKey);
              } else {
                partMode = this.store.getPartDisplayState({
                  ...a.group.part,
                  levelId: a.levelId,
                  x: a.x * 1000,
                  y: a.z * 1000
                });
                if (grpWsKey) grpModeCache.set(grpWsKey, partMode);
              }
            } else if (grpModeCache.has(a.group.id)) {
              partMode = grpModeCache.get(a.group.id);
            } else {
              partMode = this.store.getPartDisplayState(a.group.part);
              grpModeCache.set(a.group.id, partMode);
            }
          }
          effectiveMode = (lvMode === 'hidden' || partMode === 'hidden')
            ? 'hidden'
            : ((lvMode === 'ghost' || partMode === 'ghost') ? 'ghost' : 'full');
        } else {
          effectiveMode = lvMode === 'hidden' ? 'hidden' : (lvMode === 'ghost' ? 'ghost' : 'full');
        }
      }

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
      const walkingAmp = (a.state === 'WALKING' || a.state === 'CLIMBING_STAIRS') && a.speedNow > 0.08
        ? Math.min(0.48, 0.14 + a.speedNow * 0.25)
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
