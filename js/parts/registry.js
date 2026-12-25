// ==========================================================================
// Sổ Đăng Ký Các Khối Dụng Cụ Rời Chi Tiết Cao (Modular Parametric Parts Registry)
// Muốn thêm 10–50 khối dụng cụ mới: chỉ cần viết file rời trong js/parts/ rồi thêm vào mảng dưới đây!
// ==========================================================================

import { BELT_CONVEYOR_1M_MODULE } from './beltConveyor1m.js';
import { SPECIALIZED_CONVEYOR_MODULES } from './specializedConveyors.js';
import { MATERIAL_SHELF_RACK_MODULE } from './materialShelfRack.js';
import { renderThumbnailDataUrl } from '../import/normalize.js';

export const PARAMETRIC_PART_MODULES = [
  BELT_CONVEYOR_1M_MODULE,
  MATERIAL_SHELF_RACK_MODULE
];

const ALL_PARAMETRIC_MODULES = [
  BELT_CONVEYOR_1M_MODULE,
  MATERIAL_SHELF_RACK_MODULE,
  ...SPECIALIZED_CONVEYOR_MODULES
];

const _byModuleId = new Map(ALL_PARAMETRIC_MODULES.map(m => [m.moduleId, m]));
const _byTplId = new Map(ALL_PARAMETRIC_MODULES.map(m => [m.tplId, m]));
const _thumbCache = new Map();

export function getParametricModuleForPart(partOrTpl) {
  if (!partOrTpl) return null;
  if (partOrTpl.moduleId && _byModuleId.has(partOrTpl.moduleId)) {
    return _byModuleId.get(partOrTpl.moduleId);
  }
  const aid = String(partOrTpl.assetId || '');
  if (aid === 'STR_MAT_SHELF_01') return _byModuleId.get('material_shelf_rack');
  if (aid === 'CNV_PTH_CHAIN_01') return _byModuleId.get('pth_chain_conveyor');
  if (aid === 'CNV_WHEEL_MANUAL_01') return _byModuleId.get('wheel_manual_conveyor');
  if (aid === 'CNV_JIG_RETURN_HORIZ_01') return _byModuleId.get('jig_return_horiz_conveyor');
  if (aid === 'CNV_JIG_XFER_CROSS_01') return _byModuleId.get('jig_xfer_cross_conveyor');
  if (aid === 'CNV_BALL_TRANSFER_01') return _byModuleId.get('ball_transfer_table');
  if (aid === 'CNV_CURVE_90_01' || aid === 'CNV_CURVE_180_01') return _byModuleId.get('curved_conveyor');
  if (aid === 'CNV_ROLLER_2M_01') return _byModuleId.get('roller_2m_conveyor');
  if (aid === 'CNV_GATE_PASS_01') return _byModuleId.get('gate_pass_conveyor');
  if (aid === 'CNV_TRANSFER_T_01') return _byModuleId.get('transfer_t_conveyor');
  if (partOrTpl.tplId && _byTplId.has(partOrTpl.tplId)) {
    return _byTplId.get(partOrTpl.tplId);
  }
  return null;
}

/**
 * Tự động chụp ảnh Icon 3D sắc nét cho tất cả các khối dụng cụ rời ngay khi khởi chạy
 */
export function bakeModuleThumbnails(THREE) {
  if (!THREE) return;
  for (const mod of PARAMETRIC_PART_MODULES) {
    if (_thumbCache.has(mod.moduleId)) {
      mod.thumbUrl = _thumbCache.get(mod.moduleId);
      continue;
    }
    try {
      const sample3d = mod.build3D(THREE, mod);
      const url = renderThumbnailDataUrl(THREE, sample3d, 256);
      _thumbCache.set(mod.moduleId, url);
      mod.thumbUrl = url;
    } catch (_) {
      // Bỏ qua nếu trình duyệt hạn chế offscreen context
    }
  }
}
