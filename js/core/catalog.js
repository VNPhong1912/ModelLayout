// ==========================================================================
// Kho Part Công Nghiệp & Hệ Thống CAD Layers Chuẩn AutoCAD
// Đơn vị chuẩn: milimet (mm)
// ==========================================================================

import { PARAMETRIC_PART_MODULES } from '../parts/registry.js';

export const CAD_LAYERS = [
  { id: '0_GRID_AXIS',   name: '0_GRID_AXIS (Lưới trục cột)',     color: '#ef4444', aci: 1,  visible: true },
  { id: '1_COLUMN_WALL', name: '1_COLUMN_WALL (Cột & Tường)',     color: '#94a3b8', aci: 7,  visible: true },
  { id: '2_WALKWAY',     name: '2_WALKWAY (Lối đi & Xe nâng)',    color: '#eab308', aci: 2,  visible: true },
  { id: '3_CONVEYOR',    name: '3_CONVEYOR (Hệ băng tải)',        color: '#10b981', aci: 3,  visible: true },
  { id: '4_MACHINE',     name: '4_MACHINE (Máy, Robot, Lò sấy)',  color: '#0ea5e9', aci: 4,  visible: true },
  { id: '5_WORKSTATION', name: '5_WORKSTATION (Bàn & Công nhân)', color: '#f97316', aci: 30, visible: true },
  { id: '6_STORAGE',     name: '6_STORAGE (Kệ kho & Pallet)',     color: '#a855f7', aci: 6,  visible: true },
  { id: '7_FLOOR_IMG',   name: '7_FLOOR_IMG (Ảnh sàn thực tế)',   color: '#14b8a6', aci: 4,  visible: true },
  { id: '8_TEXT_DIM',    name: '8_TEXT_DIM (Nhãn tên & KT)',      color: '#e2e8f0', aci: 7,  visible: true },
  { id: '9_OFFICE',      name: '9_OFFICE (Văn phòng)',            color: '#60a5fa', aci: 5,  visible: true },
  { id: '10_FURNITURE',  name: '10_FURNITURE (Nội thất)',         color: '#f472b6', aci: 6,  visible: true },
  { id: '11_MECHANICAL', name: '11_MECHANICAL (Cơ khí)',          color: '#a3a3a3', aci: 8,  visible: true },
  { id: '12_MEP',        name: '12_MEP (Điện, ống, máng cáp)',    color: '#fb923c', aci: 30, visible: true },
  { id: '13_RETAIL',     name: '13_RETAIL (Cửa hàng)',            color: '#4ade80', aci: 3,  visible: true }
];

// Lĩnh vực của thư viện Part (mỗi lĩnh vực là 1 kệ trong khay đồ + 1 layer CAD)
export const DOMAINS = [
  { id: 'factory',    name: 'Nhà xưởng',  icon: '🏭', layer: '4_MACHINE' },
  { id: 'warehouse',  name: 'Kho bãi',    icon: '📦', layer: '6_STORAGE' },
  { id: 'office',     name: 'Văn phòng',  icon: '💼', layer: '9_OFFICE' },
  { id: 'furniture',  name: 'Nội thất',   icon: '🛋️', layer: '10_FURNITURE' },
  { id: 'mechanical', name: 'Cơ khí',     icon: '🔩', layer: '11_MECHANICAL' },
  { id: 'mep',        name: 'Điện / MEP', icon: '⚡', layer: '12_MEP' },
  { id: 'retail',     name: 'Cửa hàng',   icon: '🛍️', layer: '13_RETAIL' }
];

export const MOUNT_TYPES = [
  { id: 'floor',   name: 'Đặt trên sàn' },
  { id: 'wall',    name: 'Bám tường' },
  { id: 'ceiling', name: 'Treo trần' }
];

export const FLOOR_SURFACE_TYPES = [
  { id: 'tile',          name: 'Sàn gạch',    defaultColor: '#cbd5e1', defaultTileW: 600,  defaultTileL: 600 },
  { id: 'epoxy_esd',     name: 'Epoxy ESD',   defaultColor: '#1d6b52', defaultTileW: 3000, defaultTileL: 3000 },
  { id: 'checker_metal', name: 'Kim loại',    defaultColor: '#64748b', defaultTileW: 1200, defaultTileL: 2400 },
  { id: 'concrete',      name: 'Bê tông',     defaultColor: '#334155', defaultTileW: 6000, defaultTileL: 6000 },
  { id: 'wood',          name: 'Sàn gỗ',      defaultColor: '#8b5a2b', defaultTileW: 200,  defaultTileL: 1200 }
];

export const CATALOG_CATEGORIES = [
  { id: 'all',       name: 'Tất cả' },
  { id: 'conveyor',  name: 'Băng tải' },
  { id: 'machine',   name: 'Máy & Robot' },
  { id: 'station',   name: 'Bàn & CN' },
  { id: 'logistics', name: 'Kho & Kệ' },
  { id: 'structure', name: 'Kết cấu' }
];

export const DEFAULT_PART_CATALOG = [
  // --- CÁC KHỐI DỤNG CỤ RỜI CHI TIẾT CAO (NẠP TỪ js/parts/) ---
  ...PARAMETRIC_PART_MODULES,

  // --- BĂNG TẢI ---
  {
    tplId: 'cv-belt-3m',
    category: 'conveyor',
    shape: 'conveyor',
    name: 'Băng tải PVC 3m',
    codePrefix: 'CV',
    layer: '3_CONVEYOR',
    color: '#10b981',
    l: 3000, w: 800, h: 800,
    hasInOutPorts: true,
    workers: 0, cycle: 0, power: 0.75
  },
  {
    tplId: 'cv-belt-6m',
    category: 'conveyor',
    shape: 'conveyor',
    name: 'Băng tải PVC 6m',
    codePrefix: 'CV',
    layer: '3_CONVEYOR',
    color: '#10b981',
    l: 6000, w: 800, h: 800,
    hasInOutPorts: true,
    workers: 0, cycle: 0, power: 1.5
  },
  {
    tplId: 'cv-roller-2.4m',
    category: 'conveyor',
    shape: 'conveyor',
    name: 'Băng tải con lăn 2.4m',
    codePrefix: 'RL',
    layer: '3_CONVEYOR',
    color: '#059669',
    l: 2400, w: 900, h: 800,
    hasInOutPorts: true,
    workers: 0, cycle: 0, power: 0.5
  },
  {
    tplId: 'cv-turn-1m',
    category: 'conveyor',
    shape: 'cabinet',
    name: 'Bàn chuyển hướng 90°',
    codePrefix: 'TR',
    layer: '3_CONVEYOR',
    color: '#34d399',
    l: 1000, w: 1000, h: 800,
    hasInOutPorts: true,
    workers: 0, cycle: 3, power: 0.4
  },

  // --- MÁY SẢN XUẤT & ROBOT ---
  {
    tplId: 'mc-cnc',
    category: 'machine',
    shape: 'machine',
    name: 'Máy Gia công / Định hình',
    codePrefix: 'MC',
    layer: '4_MACHINE',
    color: '#0ea5e9',
    l: 3600, w: 2100, h: 2100,
    hasInOutPorts: true,
    workers: 1, cycle: 18, power: 12.0
  },
  {
    tplId: 'mc-robot-cell',
    category: 'machine',
    shape: 'robot',
    name: 'Cell Robot 6 bậc + Rào',
    codePrefix: 'RB',
    layer: '4_MACHINE',
    color: '#f43f5e',
    l: 3200, w: 2200, h: 2150,
    hasInOutPorts: true,
    workers: 0, cycle: 14, power: 6.5
  },
  {
    tplId: 'mc-aoi',
    category: 'machine',
    shape: 'machine',
    name: 'Máy Kiểm tra Camera AOI',
    codePrefix: 'AOI',
    layer: '4_MACHINE',
    color: '#38bdf8',
    l: 1800, w: 1600, h: 1950,
    hasInOutPorts: true,
    workers: 0, cycle: 8, power: 2.2
  },
  {
    tplId: 'mc-oven-9m',
    category: 'machine',
    shape: 'oven',
    name: 'Lò sấy hầm xuyên 9m',
    codePrefix: 'OVN',
    layer: '4_MACHINE',
    color: '#8b5cf6',
    l: 9000, w: 2300, h: 2250,
    hasInOutPorts: true,
    workers: 0, cycle: 25, power: 35.0
  },
  {
    tplId: 'mc-packer',
    category: 'machine',
    shape: 'machine',
    name: 'Máy Đóng thùng Carton',
    codePrefix: 'PK',
    layer: '4_MACHINE',
    color: '#0284c7',
    l: 3000, w: 2000, h: 1850,
    hasInOutPorts: true,
    workers: 1, cycle: 12, power: 4.0
  },
  {
    tplId: 'mc-plc-cab',
    category: 'machine',
    shape: 'cabinet',
    name: 'Tủ điện điều khiển PLC',
    codePrefix: 'CAB',
    layer: '4_MACHINE',
    color: '#64748b',
    l: 1000, w: 650, h: 1900,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 1.0
  },

  // --- BÀN THAO TÁC & TRẠM CÔNG NHÂN ---
  {
    tplId: 'ws-single',
    category: 'station',
    shape: 'workstation',
    name: 'Bàn Lắp ráp đơn (1 CN)',
    codePrefix: 'WS',
    layer: '5_WORKSTATION',
    color: '#f59e0b',
    l: 1600, w: 900, h: 800,
    hasInOutPorts: false,
    workers: 1, cycle: 20, power: 0.3
  },
  {
    tplId: 'ws-sop-rack',
    category: 'station',
    shape: 'workstation',
    name: 'Bàn Lắp có Khung đèn SOP',
    codePrefix: 'WS',
    layer: '5_WORKSTATION',
    color: '#f97316',
    l: 2000, w: 1100, h: 1650,
    hasInOutPorts: false,
    workers: 1, cycle: 22, power: 0.5
  },
  {
    tplId: 'ws-qc',
    category: 'station',
    shape: 'workstation',
    name: 'Trạm Test & QC hoàn thiện',
    codePrefix: 'QC',
    layer: '5_WORKSTATION',
    color: '#eab308',
    l: 1800, w: 1000, h: 800,
    hasInOutPorts: false,
    workers: 1, cycle: 16, power: 0.8
  },

  // --- KHO KỆ & LOGISTICS ---
  {
    tplId: 'lg-rack-3t',
    category: 'logistics',
    shape: 'rack',
    name: 'Kệ Kho Selective 3 Tầng',
    codePrefix: 'RK',
    layer: '6_STORAGE',
    color: '#a855f7',
    l: 2700, w: 1100, h: 4200,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-pallet',
    category: 'logistics',
    shape: 'pallet',
    name: 'Pallet Kiện hàng 1.2×1m',
    codePrefix: 'PLT',
    layer: '6_STORAGE',
    color: '#d97706',
    l: 1200, w: 1000, h: 1100,
    hasInOutPorts: false,
    stackable: true,
    canSupportTop: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-pallet-empty',
    category: 'logistics',
    shape: 'pallet_empty',
    name: 'Pallet Rỗng (Xếp chồng)',
    codePrefix: 'PLE',
    layer: '6_STORAGE',
    color: '#2563eb',
    l: 1200, w: 1000, h: 150,
    hasInOutPorts: false,
    stackable: true,
    canSupportTop: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-tote-klt',
    category: 'logistics',
    shape: 'tote',
    name: 'Thùng liệu nhựa KLT',
    codePrefix: 'BOX',
    layer: '6_STORAGE',
    color: '#0284c7',
    l: 600, w: 400, h: 280,
    hasInOutPorts: false,
    stackable: true,
    canSupportTop: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-carton',
    category: 'logistics',
    shape: 'tote',
    name: 'Thùng Carton hàng',
    codePrefix: 'CTN',
    layer: '6_STORAGE',
    color: '#b45309',
    l: 500, w: 400, h: 360,
    hasInOutPorts: false,
    stackable: true,
    canSupportTop: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-jig-tray',
    category: 'logistics',
    shape: 'tote',
    name: 'Khay chứa Jig',
    codePrefix: 'JTR',
    layer: '6_STORAGE',
    color: '#475569',
    l: 700, w: 500, h: 320,
    hasInOutPorts: false,
    stackable: true,
    canSupportTop: true,
    containerKind: 'jig',
    capacity: 10,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-jig-cart',
    category: 'logistics',
    shape: 'cart',
    name: 'Xe đẩy Jig',
    codePrefix: 'JCR',
    layer: '6_STORAGE',
    color: '#64748b',
    l: 1100, w: 650, h: 950,
    hasInOutPorts: false,
    containerKind: 'jig',
    capacity: 20,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'lg-forklift',
    category: 'logistics',
    shape: 'forklift',
    name: 'Xe nâng điện Forklift',
    codePrefix: 'FL',
    layer: '6_STORAGE',
    color: '#eab308',
    l: 2600, w: 1150, h: 2100,
    hasInOutPorts: false,
    workers: 1, cycle: 0, power: 8.0
  },

  // --- KẾT CẤU, CẦU THANG & CỬA ---
  {
    tplId: 'st-column-h',
    category: 'structure',
    shape: 'column',
    name: 'Cột thép chữ H',
    codePrefix: 'COL',
    layer: '1_COLUMN_WALL',
    color: '#94a3b8',
    l: 450, w: 450, h: 4200,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'st-stairs',
    category: 'structure',
    shape: 'stairs',
    name: 'Cầu thang thẳng lên tầng',
    codePrefix: 'STR',
    layer: '1_COLUMN_WALL',
    color: '#f59e0b',
    l: 3800, w: 1200, h: 3600,
    hasInOutPorts: false,
    cutsUpperSlab: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'st-stairs-l',
    category: 'structure',
    shape: 'stairs_l',
    name: 'Cầu thang chữ L chiếu nghỉ',
    codePrefix: 'STL',
    layer: '1_COLUMN_WALL',
    color: '#f59e0b',
    l: 2800, w: 2400, h: 3600,
    hasInOutPorts: false,
    cutsUpperSlab: true,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'st-door',
    category: 'structure',
    shape: 'door',
    name: 'Cửa đi 1 cánh',
    codePrefix: 'DR',
    layer: '1_COLUMN_WALL',
    color: '#38bdf8',
    l: 950, w: 240, h: 2150,
    mount: 'wall',
    elevation: 0,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'st-roller-door',
    category: 'structure',
    shape: 'roller_door',
    name: 'Cửa cuốn lớn xe nâng',
    codePrefix: 'RDR',
    layer: '1_COLUMN_WALL',
    color: '#0ea5e9',
    l: 3200, w: 280, h: 3400,
    mount: 'wall',
    elevation: 0,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 0
  },
  {
    tplId: 'st-window',
    category: 'structure',
    shape: 'window',
    name: 'Cửa sổ kính',
    codePrefix: 'WIN',
    layer: '1_COLUMN_WALL',
    color: '#7dd3fc',
    l: 1600, w: 220, h: 1200,
    mount: 'wall',
    elevation: 1000,
    hasInOutPorts: false,
    workers: 0, cycle: 0, power: 0
  }
];

// Bàn thao tác và kệ kho cho phép đặt thùng liệu / thiết bị nhỏ lên mặt trên
for (const t of DEFAULT_PART_CATALOG) {
  t.domain = t.category === 'logistics' ? 'warehouse' : 'factory';
  if (t.shape === 'workstation' || t.shape === 'rack' || t.shape === 'cart' || t.shape === 'shelf') {
    t.canSupportTop = true;
  }
}
