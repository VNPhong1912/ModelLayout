// ==========================================================================
// Tự Động Căn Chỉnh Thông Minh Kiểu Excel / PowerPoint (Smart Alignment Guides)
// - Căn thẳng hàng Mép trái, Tâm dọc, Mép phải, Mép trên, Tâm ngang, Mép dưới
// - Căn đều khoảng cách (Equal Spacing) giữa 3 khối liên tiếp
// ==========================================================================

import { degToRad } from '../core/snap.js';

function getAxisAlignedBox(p) {
  const r = degToRad(p.rotDeg || 0);
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  const halfX = (p.l * c + p.w * s) * 0.5;
  const halfY = (p.l * s + p.w * c) * 0.5;
  return {
    minX: p.x - halfX,
    cx: p.x,
    maxX: p.x + halfX,
    halfX,
    minY: p.y - halfY,
    cy: p.y,
    maxY: p.y + halfY,
    halfY
  };
}

/**
 * Tính vị trí đã bắt dính căn hàng + danh sách tia gióng 3D hiển thị trên mặt sàn
 */
export function computeSmartAlignment(candidate, allParts, excludeIds = new Set(), tolMm = 320, searchRadiusMm = 20000, opts = null) {
  const cBox = getAxisAlignedBox(candidate);
  const peers = [];
  const isVis = typeof opts?.isPartVisible === 'function' ? opts.isPartVisible : null;

  for (const p of allParts) {
    if (p.id === candidate.id || excludeIds.has(p.id)) continue;
    if (p.lineId === 'line-struct') continue; // Bỏ qua hàng cột lưới để không làm nhiễu căn đồ đạc
    if ((p.levelId || 'lv-1') !== (candidate.levelId || 'lv-1')) continue;
    if (isVis && !isVis(p)) continue;
    if (Math.hypot(p.x - candidate.x, p.y - candidate.y) > searchRadiusMm) continue;
    peers.push({ part: p, box: getAxisAlignedBox(p) });
  }

  if (!peers.length) {
    return { x: candidate.x, y: candidate.y, guides: [] };
  }

  let bestDx = null;
  let bestDistX = tolMm;
  let guideX = null;

  let bestDy = null;
  let bestDistY = tolMm;
  let guideY = null;

  const myAnchorsX = [
    { val: cBox.minX, offset: -cBox.halfX },
    { val: cBox.cx,   offset: 0 },
    { val: cBox.maxX, offset: cBox.halfX }
  ];
  const myAnchorsY = [
    { val: cBox.minY, offset: -cBox.halfY },
    { val: cBox.cy,   offset: 0 },
    { val: cBox.maxY, offset: cBox.halfY }
  ];

  for (const { box } of peers) {
    const peerX = [box.minX, box.cx, box.maxX];
    for (const ma of myAnchorsX) {
      for (const px of peerX) {
        const diff = px - ma.val;
        const ad = Math.abs(diff);
        if (ad < bestDistX) {
          bestDistX = ad;
          bestDx = diff;
          guideX = {
            x1: px,
            y1: Math.min(cBox.minY, box.minY) - 600,
            x2: px,
            y2: Math.max(cBox.maxY, box.maxY) + 600,
            kind: 'align'
          };
        }
      }
    }

    const peerY = [box.minY, box.cy, box.maxY];
    for (const ma of myAnchorsY) {
      for (const py of peerY) {
        const diff = py - ma.val;
        const ad = Math.abs(diff);
        if (ad < bestDistY) {
          bestDistY = ad;
          bestDy = diff;
          guideY = {
            x1: Math.min(cBox.minX, box.minX) - 600,
            y1: py,
            x2: Math.max(cBox.maxX, box.maxX) + 600,
            y2: py,
            kind: 'align'
          };
        }
      }
    }
  }

  let outX = bestDx !== null ? Math.round(candidate.x + bestDx) : candidate.x;
  let outY = bestDy !== null ? Math.round(candidate.y + bestDy) : candidate.y;
  const guides = [];
  if (guideX) guides.push(guideX);
  if (guideY) guides.push(guideY);

  // Căn đều khoảng cách (Equal Spacing dọc trục X khi cùng hàng Y)
  if (bestDx === null) {
    const sameRow = peers
      .filter(p => Math.abs(p.box.cy - outY) < Math.max(cBox.halfY, p.box.halfY) * 1.2)
      .sort((a, b) => a.box.cx - b.box.cx);

    for (let i = 0; i + 1 < sameRow.length; i++) {
      const A = sameRow[i].box, B = sameRow[i + 1].box;
      const gap = B.minX - A.maxX;
      if (gap < 100 || gap > 8000) continue;

      // Xếp tiếp bên phải B với đúng khoảng hở gap
      const targetRightX = B.maxX + gap + cBox.halfX;
      if (Math.abs(targetRightX - outX) < tolMm) {
        outX = Math.round(targetRightX);
        guides.push(
          { x1: A.maxX, y1: A.cy, x2: B.minX, y2: A.cy, kind: 'spacing' },
          { x1: B.maxX, y1: B.cy, x2: outX - cBox.halfX, y2: B.cy, kind: 'spacing' }
        );
        break;
      }
      // Xếp tiếp bên trái A với đúng khoảng hở gap
      const targetLeftX = A.minX - gap - cBox.halfX;
      if (Math.abs(targetLeftX - outX) < tolMm) {
        outX = Math.round(targetLeftX);
        guides.push(
          { x1: A.maxX, y1: A.cy, x2: B.minX, y2: A.cy, kind: 'spacing' },
          { x1: outX + cBox.halfX, y1: A.cy, x2: A.minX, y2: A.cy, kind: 'spacing' }
        );
        break;
      }
    }
  }

  return { x: outX, y: outY, guides };
}
