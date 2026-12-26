// ==========================================================================
// 3-Language Catalog & Asset Name Dictionary (VI / ZH / EN)
// Covers all 96 SI Asset Contracts, Parametric Modules, Legacy Catalog & Templates
// ==========================================================================

export const ASSET_NAMES_I18N = {
  // --- CNT (10) ---
  CNT_CARTON_BOX_01:     { vi: 'Thùng Carton đóng gói thành phẩm', zh: '成品包装纸箱', en: 'Finished Goods Carton Box', s_vi: 'Thùng Carton', s_zh: '包装纸箱', s_en: 'Carton Box' },
  CNT_ESD_BIN_01:        { vi: 'Thùng nhựa ESD CIPS', zh: 'ESD 防静电周转箱', en: 'ESD Component Bin (CIPS)', s_vi: 'Thùng ESD', s_zh: 'ESD 料箱', s_en: 'ESD Bin' },
  CNT_ESD_TRAY_01:       { vi: 'Khay rãnh ESD đen', zh: '黑色 ESD 隔板托盘', en: 'Black ESD Slotted Tray', s_vi: 'Khay ESD đen', s_zh: 'ESD 托盘', s_en: 'ESD Tray' },
  CNT_JIG_TRAY_01:       { vi: 'Khay chứa Jig chuyên dụng ESD', zh: 'ESD 治具专用周转箱', en: 'Dedicated ESD Jig Tray', s_vi: 'Khay chứa Jig', s_zh: '治具周转箱', s_en: 'Jig Tray' },
  CNT_PALLET_CAGE_01:    { vi: 'Pallet Lồng thép gấp gọn (1.2×1m)', zh: '折叠钢网仓库笼 (1.2×1m)', en: 'Collapsible Steel Mesh Cage Pallet (1.2×1m)', s_vi: 'Pallet Lồng thép', s_zh: '钢网仓库笼', s_en: 'Mesh Cage Pallet' },
  CNT_PALLET_ESD_01:     { vi: 'Pallet Nhựa tĩnh điện ESD (1.1×1.1m)', zh: 'ESD 防静电塑料托盘 (1.1×1.1m)', en: 'ESD Conductive Plastic Pallet (1.1×1.1m)', s_vi: 'Pallet ESD', s_zh: 'ESD 托盘', s_en: 'ESD Pallet' },
  CNT_PALLET_PLASTIC_01: { vi: 'Pallet Nhựa tải nặng HDPE (1.2×1m)', zh: '重载 HDPE 塑料托盘 (1.2×1m)', en: 'Heavy-Duty HDPE Plastic Pallet (1.2×1m)', s_vi: 'Pallet Nhựa HDPE', s_zh: '塑料托盘', s_en: 'HDPE Pallet' },
  CNT_PALLET_WOOD_01:    { vi: 'Pallet Gỗ ISO 4 hướng (1.2×1m)', zh: 'ISO 四向进叉木托盘 (1.2×1m)', en: 'ISO 4-Way Wooden Pallet (1.2×1m)', s_vi: 'Pallet Gỗ ISO', s_zh: '木托盘', s_en: 'Wood Pallet' },
  CNT_SMT_MAGAZINE_01:   { vi: 'Khay Magazine đựng PCB SMT (50 khe)', zh: 'SMT PCB 上下料架 (50槽)', en: 'SMT PCB Magazine Rack (50 Slots)', s_vi: 'Khay Magazine SMT', s_zh: 'SMT 料架', s_en: 'SMT Magazine' },
  CNT_TOTE_KLT_01:       { vi: 'Thùng nhựa KLT tiêu chuẩn', zh: '标准 KLT 塑料周转箱', en: 'Standard KLT Plastic Tote', s_vi: 'Thùng nhựa KLT', s_zh: 'KLT 周转箱', s_en: 'KLT Tote' },

  // --- CNV (13) ---
  CNV_BALL_TRANSFER_01:    { vi: 'Bàn băng tải bi lăn thủ công (Ball Transfer)', zh: '手动万向滚珠输送台', en: 'Manual Ball Transfer Table', s_vi: 'Bàn bi lăn', s_zh: '万向滚珠台', s_en: 'Ball Transfer' },
  CNV_BELT_1M_01:          { vi: 'Băng tải PVC 1M (Kéo giãn + Phụ kiện)', zh: '1M PVC 皮带输送线 (可伸缩+配件)', en: 'PVC Belt Conveyor 1m (Stretchable + Acc.)', s_vi: 'Băng tải PVC', s_zh: 'PVC 皮带线', s_en: 'PVC Belt Conv.' },
  CNV_CHAIN_TRACK_01:      { vi: 'Máng băng tải xích kẹp biên viền vàng', zh: '金边双链条输送导槽', en: 'Gold-Rim Dual-Chain Conveyor Track', s_vi: 'Máng xích viền vàng', s_zh: '金边链槽', s_en: 'Chain Track' },
  CNV_CURVE_180_01:        { vi: 'Băng tải cong chữ U 180°', zh: '180° U型转弯输送机', en: '180° U-Turn Curved Conveyor', s_vi: 'Băng cong 180°', s_zh: '180° 转弯线', s_en: '180° Curve Conv.' },
  CNV_CURVE_90_01:         { vi: 'Băng tải cong 90°', zh: '90° 转弯输送机', en: '90° Curved Conveyor', s_vi: 'Băng cong 90°', s_zh: '90° 转弯线', s_en: '90° Curve Conv.' },
  CNV_GATE_PASS_01:        { vi: 'Cổng gập băng tải cho OP đi qua (Gate)', zh: '人员通行翻板输送门', en: 'Hinged Walk-Through Gate Conveyor', s_vi: 'Cổng gập OP', s_zh: '翻板通行门', s_en: 'Pass-Thru Gate' },
  CNV_JIG_RETURN_01:       { vi: 'Băng tải hồi Jig tầng dưới (0.25m)', zh: '底层治具回流输送线 (0.25m)', en: 'Under-Deck Jig Return Conveyor (0.25m)', s_vi: 'Hồi Jig gầm', s_zh: '底层回流线', s_en: 'Under Jig Return' },
  CNV_JIG_RETURN_HORIZ_01: { vi: 'Băng tải hồi Jig dọc (SMT)', zh: 'SMT 水平纵向治具回流线', en: 'Horizontal Longitudinal Jig Return (SMT)', s_vi: 'Hồi Jig dọc SMT', s_zh: 'SMT 纵向回流', s_en: 'SMT Jig Return' },
  CNV_JIG_XFER_CROSS_01:   { vi: 'Băng tải chuyển Jig ngang 90° (SMT)', zh: 'SMT 90° 横向移栽回流台', en: '90° Cross Jig Transfer Conveyor (SMT)', s_vi: 'Chuyển Jig ngang', s_zh: '90° 横向移栽', s_en: '90° Cross Xfer' },
  CNV_PTH_CHAIN_01:        { vi: 'Băng tải PTH 2 dải dây xích 2 bên', zh: 'PTH 双侧链条插件线', en: 'PTH Dual-Edge Chain Conveyor', s_vi: 'Băng xích PTH', s_zh: 'PTH 双链线', s_en: 'PTH Chain Conv.' },
  CNV_ROLLER_2M_01:        { vi: 'Băng tải con lăn 2m (Roller Conveyor)', zh: '2m 滚筒输送线', en: 'Powered Roller Conveyor 2m', s_vi: 'Băng con lăn', s_zh: '滚筒输送线', s_en: 'Roller Conveyor' },
  CNV_TRANSFER_T_01:       { vi: 'Bàn chuyển hướng chữ T (Diverter 90°)', zh: 'T型 90° 分流移栽机', en: 'T-Junction 90° Diverter Table', s_vi: 'Chuyển hướng T', s_zh: 'T型分流台', s_en: 'T-Diverter' },
  CNV_WHEEL_MANUAL_01:     { vi: 'Băng tải bánh xe đen thủ công (OP đẩy tay)', zh: '手动黑色滚轮滑轨线 (手推)', en: 'Manual Black-Wheel Gravity Conveyor', s_vi: 'Băng bánh xe đen', s_zh: '手动滚轮线', s_en: 'Manual Wheel Conv.' },

  // --- FAC (17) ---
  FAC_AIR_COMPRESSOR_01:      { vi: 'Cụm máy nén khí trục vít + Bình tích áp', zh: '螺杆空压机与储气罐机组', en: 'Screw Air Compressor & Receiver Tank', s_vi: 'Máy nén khí', s_zh: '螺杆空压机', s_en: 'Air Compressor' },
  FAC_AIR_SHOWER_01:          { vi: 'Buồng thổi bụi phòng sạch (Air Shower)', zh: '洁净室风淋室', en: 'Cleanroom Air Shower Booth', s_vi: 'Buồng Air Shower', s_zh: '风淋室', s_en: 'Air Shower' },
  FAC_DOCK_LEVELER_01:        { vi: 'Cửa Dock xuất nhập hàng + Đệm chắn xe', zh: '装卸货月台与门封', en: 'Loading Dock Leveler & Shelter', s_vi: 'Cửa Dock hàng', s_zh: '装卸货月台', s_en: 'Dock Leveler' },
  FAC_DOOR_GLASS_FROST_DBL_01: { vi: 'Cửa kính mờ khung Inox 2 cánh', zh: '不锈钢框双开磨砂玻璃门', en: 'Double Frosted Glass Inox Door', s_vi: 'Cửa kính mờ 2C', s_zh: '双开磨砂门', s_en: 'Frosted Dbl Door' },
  FAC_DOOR_STEEL_DBL_01:      { vi: 'Cửa thép công nghiệp 2 cánh có ô kính', zh: '双开带视窗工业钢门', en: 'Double Steel Door w/ Vision Windows', s_vi: 'Cửa thép 2 cánh', s_zh: '双开钢门', s_en: 'Steel Dbl Door' },
  FAC_DOOR_WOOD_SIDELITE_01:  { vi: 'Cửa gỗ văn phòng kèm ô kính bên', zh: '带侧窗木质办公门', en: 'Oak Office Door w/ Glass Sidelight', s_vi: 'Cửa gỗ ô kính', s_zh: '带窗木门', s_en: 'Oak Sidelight Door' },
  FAC_ESD_TURNSTILE_01:       { vi: 'Cổng kiểm tra tĩnh điện ESD (Turnstile)', zh: 'ESD 静电测试三辊闸', en: 'ESD Access Control Turnstile', s_vi: 'Cổng test ESD', s_zh: 'ESD 测试闸机', s_en: 'ESD Turnstile' },
  FAC_FREIGHT_ELEVATOR_01:    { vi: 'Thang máy chở hàng & Xe nâng đa tầng', zh: '跨层重载货运电梯 (支持叉车/AGV)', en: 'Multi-Floor Freight & Forklift Elevator', s_vi: 'Thang máy đa tầng', s_zh: '跨层货梯', s_en: 'Freight Elevator' },
  FAC_HIGHSPEED_DOOR_01:      { vi: 'Cửa cuốn nhanh phòng sạch (High-Speed Door)', zh: '洁净室快速卷帘门', en: 'Cleanroom High-Speed Roll-Up Door', s_vi: 'Cửa cuốn nhanh', s_zh: '快速卷帘门', s_en: 'High-Speed Door' },
  FAC_OFFICE_BOOTH_01:        { vi: 'Phòng kính điều hành xưởng (Shopfloor Office)', zh: '车间玻璃中控办公室', en: 'Shopfloor Glass Control Office', s_vi: 'Phòng điều hành', s_zh: '车间办公室', s_en: 'Shopfloor Office' },
  FAC_OFFICE_DESK_01:         { vi: 'Bàn làm việc đơn', s_vi: 'Bàn đơn', zh: '单人办公桌', s_zh: '单人桌', en: 'Single Office Desk', s_en: 'Single Desk' },
  FAC_OFFICE_CLUSTER_01:      { vi: 'Cụm bàn văn phòng đôi', s_vi: 'Cụm bàn đôi', zh: '双人对坐办公桌', s_zh: '双人桌', en: 'Cubicle Desk Cluster (2P)', s_en: 'Desk Cluster' },
  FAC_OFFICE_MANAGER_DESK_01: { vi: 'Bàn quản lý chữ L', s_vi: 'Bàn chữ L', zh: '主管L型办公桌', s_zh: 'L型桌', en: 'L-Shaped Manager Desk', s_en: 'L-Desk' },
  FAC_OFFICE_MEETING_01:      { vi: 'Bàn họp 6 người', s_vi: 'Bàn họp 6P', zh: '6人会议桌', s_zh: '会议桌', en: 'Conference Table (6P)', s_en: 'Meeting Table' },
  FAC_OFFICE_PC_01:           { vi: 'Bộ máy tính để bàn (PC)', s_vi: 'Bộ PC', zh: '台式电脑套装', s_zh: '台式PC', en: 'Desktop PC Set', s_en: 'Desktop PC' },
  FAC_OFFICE_DUAL_PC_01:      { vi: 'Bộ 2 màn hình & Laptop', s_vi: '2 Màn & Lap', zh: '双屏与笔记本套装', s_zh: '双屏PC', en: 'Dual Monitor & Laptop', s_en: 'Dual PC' },
  FAC_WINDOW_ALU_DARK_01:     { vi: 'Cửa sổ khung nhôm kính tối màu', zh: '铝框深色工业窗', en: 'Dark Glass Aluminum Window', s_vi: 'Cửa sổ nhôm kính', s_zh: '铝框暗窗', s_en: 'Dark Alu Window' },

  // --- JIG (6) ---
  JIG_ASM_TRAY_01:     { vi: 'Khay đen lắp ráp ESD (Jig Khay Lắp Ráp)', zh: '黑色 ESD 装配托盘治具', en: 'Black ESD Assembly Carrier Tray', s_vi: 'Khay lắp ráp ESD', s_zh: 'ESD 装配托盘', s_en: 'ESD Asm Tray' },
  JIG_CARRIER_01:      { vi: 'Đế Jig Carrier chở mạch', zh: '小型过炉载具治具', en: 'Compact Solder Pallet Carrier Jig', s_vi: 'Đế Jig Carrier', s_zh: '小型载具', s_en: 'Carrier Jig' },
  JIG_INVERTER_01:     { vi: 'Trạm lật mạch tự động 180° (Inverter)', zh: '180° 自动翻板机', en: '180° Automatic Board Inverter', s_vi: 'Trạm lật mạch', s_zh: '自动翻板机', s_en: 'Board Inverter' },
  JIG_LIFTER_01:       { vi: 'Bàn nâng hạ hồi Jig (0.25m ↔ 0.80m)', zh: '治具回流升降机 (0.25m ↔ 0.80m)', en: 'Jig Return Lifter (0.25m ↔ 0.80m)', s_vi: 'Bàn nâng hạ Jig', s_zh: '治具升降机', s_en: 'Jig Lifter' },
  JIG_SMT_OVEN_01:     { vi: 'Jig qua lò lớn chuẩn SMT (Reflow/Wave Pallet)', zh: 'SMT 大型过炉载具 (回流/波峰)', en: 'Large SMT Reflow/Wave Oven Jig', s_vi: 'Jig lò lớn SMT', s_zh: 'SMT 过炉治具', s_en: 'SMT Oven Jig' },
  JIG_TEST_FIXTURE_01: { vi: 'Jig Test chức năng (ICT / FCT Test Fixture)', zh: 'ICT / FCT 功能测试治具', en: 'ICT / FCT Test Fixture Jig', s_vi: 'Jig Test ICT/FCT', s_zh: '测试治具', s_en: 'Test Fixture Jig' },

  // --- LGC (8) ---
  LGC_AGV_CHARGER_01:   { vi: 'Trạm sạc tự động AGV / AMR', zh: 'AGV / AMR 自动充电桩', en: 'AGV / AMR Auto Charging Dock', s_vi: 'Trạm sạc AGV', s_zh: 'AGV 充电桩', s_en: 'AGV Charger' },
  LGC_ANDON_BOARD_01:   { vi: 'Bảng TV KPI & Andon quản lý chuyền', zh: '产线 KPI / Andon 电子看板', en: 'Line KPI & Andon LED Display Board', s_vi: 'Bảng TV Andon', s_zh: 'Andon 看板', s_en: 'Andon Board' },
  LGC_BOLLARD_GUARD_01: { vi: 'Rào chắn bảo vệ va đập xe nâng (Guardrail)', zh: '叉车防撞护栏', en: 'Forklift Impact Guardrail Bollard', s_vi: 'Rào chống va đập', s_zh: '防撞护栏', s_en: 'Guardrail' },
  LGC_FIRE_STATION_01:  { vi: 'Trụ PCCC & Bình chữa cháy 5S', zh: '5S 消防器材站与灭火器', en: '5S Fire Hydrant & Extinguisher Station', s_vi: 'Trụ PCCC 5S', s_zh: '消防站', s_en: 'Fire Station' },
  LGC_PLC_CABINET_01:   { vi: 'Tủ điện điều khiển PLC công nghiệp', zh: '工业 PLC 电气控制柜', en: 'Industrial PLC Control Cabinet', s_vi: 'Tủ điện PLC', s_zh: 'PLC 控制柜', s_en: 'PLC Cabinet' },
  LGC_SAFETY_FENCE_01:  { vi: 'Hàng rào an toàn Robot 1.5m', zh: '1.5m 机器人安全围栏', en: '1.5m Robot Safety Fence', s_vi: 'Hàng rào Robot', s_zh: '安全围栏', s_en: 'Safety Fence' },
  LGC_STOPPER_01:       { vi: 'Cụm Stopper & Cảm biến chặn hàng', zh: '气动阻挡器与到位传感器', en: 'Pneumatic Stopper & Photo Sensor', s_vi: 'Cụm Stopper', s_zh: '阻挡器', s_en: 'Stopper Unit' },
  LGC_TRASH_5S_01:      { vi: 'Trạm phân loại rác 5S (3 ngăn)', zh: '5S 三分类回收站', en: '5S 3-Bin Sorting Waste Station', s_vi: 'Thùng rác 5S', s_zh: '5S 分类垃圾站', s_en: '5S Waste Station' },
  LGC_TRASH_OP_01:      { vi: 'Thùng rác OP', zh: 'ESD脚踏垃圾桶', en: 'OP Trash Bin', s_vi: 'Thùng rác OP', s_zh: 'ESD脚踏垃圾桶', s_en: 'OP Trash Bin' },
  LGC_WAYPOINT_PIN_01:  { vi: 'Ghim định vị điểm đến (Phạm vi bán kính m)', zh: '定位图钉目标点 (可调半径范围)', en: 'Location Waypoint Pin (Radius Zone)', s_vi: 'Ghim định vị', s_zh: '定位图钉', s_en: 'Location Pin' },

  // --- MCH (40) ---
  MCH_AOI_INLINE_01:       { vi: 'Máy kiểm tra quang học AOI', zh: '在线 3D AOI 光学检测机', en: 'Inline 3D AOI Inspection Machine', s_vi: 'Máy AOI 3D', s_zh: 'AOI 检测机', s_en: 'Inline AOI' },
  MCH_ATE_RACK_STATION_01: { vi: 'Trạm test ATE', zh: 'ATE电源测试工位', en: 'ATE Power Station', s_vi: 'Trạm test ATE', s_zh: 'ATE电源测试工位', s_en: 'ATE Power Station' },
  MCH_AUTO_TEST_CELL_01:   { vi: 'Máy Test tự động 2 khoang kính xanh (Inline FCT)', zh: '双腔蓝窗在线自动测试机 (FCT)', en: 'Dual-Bay Inline Auto Test Cell (FCT)', s_vi: 'Máy Test 2 khoang', s_zh: '双腔测试机', s_en: 'Dual-Bay Test Cell' },
  MCH_BUFFER_NG_01:        { vi: 'Bộ đệm & Phân loại NG (Buffer)', zh: '在线缓存与 NG 分拣机', en: 'Inline Buffer & NG Diverter', s_vi: 'Bộ đệm NG', s_zh: 'NG 缓存分拣机', s_en: 'NG Buffer' },
  MCH_BURNIN_CHAMBER_01:   { vi: 'Buồng lão hóa nhiệt (Burn-in Chamber)', zh: '高温老化测试箱 (Burn-in)', en: 'Thermal Burn-In Test Chamber', s_vi: 'Buồng Burn-in', s_zh: '老化测试箱', s_en: 'Burn-In Chamber' },
  MCH_BURNIN_WALKIN_01:    { vi: 'Buồng Burn-In', zh: '步入式老化房', en: 'Walk-In Burn-In', s_vi: 'Buồng Burn-In', s_zh: '步入式老化房', s_en: 'Walk-In Burn-In' },
  MCH_CASE_SEALER_01:      { vi: 'Máy dán băng keo thùng Carton tự động', zh: '全自动纸箱封箱机', en: 'Automatic Carton Case Sealer', s_vi: 'Máy dán thùng', s_zh: '自动封箱机', s_en: 'Case Sealer' },
  MCH_CHECKWEIGHER_01:     { vi: 'Máy cân kiểm tra & Đẩy NG (Checkweigher)', zh: '在线检重剔除机', en: 'Inline Checkweigher & NG Rejector', s_vi: 'Máy cân kiểm tra', s_zh: '在线检重机', s_en: 'Checkweigher' },
  MCH_CLAMSHELL_ICT_01:    { vi: 'ICT vỏ sò', zh: '翻盖式ICT测试治具', en: 'ICT Clamshell', s_vi: 'ICT vỏ sò', s_zh: '翻盖式ICT测试治具', s_en: 'ICT Clamshell' },
  MCH_CONFORMAL_COAT_01:   { vi: 'Máy phủ keo', zh: '在线三防漆涂覆机', en: 'Conformal Coater', s_vi: 'Máy phủ keo', s_zh: '在线三防漆涂覆机', s_en: 'Conformal Coater' },
  MCH_CURING_OVEN_01:      { vi: 'Lò sấy băng tải (Curing Oven)', zh: '隧道式固化烘箱', en: 'Tunnel Conveyor Curing Oven', s_vi: 'Lò sấy băng tải', s_zh: '固化烘箱', s_en: 'Curing Oven' },
  MCH_DEPANEL_V_CUT_01:    { vi: 'Máy cắt V-Cut', zh: '台式V-Cut分板机', en: 'V-Cut Depanel', s_vi: 'Máy cắt V-Cut', s_zh: '台式V-Cut分板机', s_en: 'V-Cut Depanel' },
  MCH_DISPENSER_01:        { vi: 'Máy điểm keo tự động (Dispenser)', zh: '全自动三轴点胶机', en: 'Automatic 3-Axis Glue Dispenser', s_vi: 'Máy điểm keo', s_zh: '自动点胶机', s_en: 'Glue Dispenser' },
  MCH_FLUX_SPRAY_01:       { vi: 'Buồng phun Flux tự động', zh: '在线自动助焊剂喷涂机', en: 'Automatic Inline Flux Sprayer', s_vi: 'Buồng phun Flux', s_zh: '自动喷雾机', s_en: 'Flux Sprayer' },
  MCH_GLUE_SEMI_DUAL_01:   { vi: 'Máy điểm keo bán tự động 2 làn (1 đầu phun)', zh: '双工位单头半自动点胶机', en: 'Dual-Lane Semi-Auto Glue Dispenser (1 Nozzle)', s_vi: 'Điểm keo 2 làn', s_zh: '双工位点胶机', s_en: '2-Lane Dispenser' },
  MCH_GLUE_SEMI_SINGLE_01: { vi: 'Máy điểm keo bán tự động 1 làn (1 đầu phun)', zh: '单工位单头半自动点胶机', en: 'Single-Lane Semi-Auto Glue Dispenser (1 Nozzle)', s_vi: 'Điểm keo 1 làn', s_zh: '单工位点胶机', s_en: '1-Lane Dispenser' },
  MCH_ICT_FCT_01:          { vi: 'Máy test mạch ICT / FCT', zh: '在线 ICT / FCT 电路测试机', en: 'Inline ICT / FCT Circuit Tester', s_vi: 'Máy Test ICT/FCT', s_zh: 'ICT/FCT 测试机', s_en: 'ICT / FCT Tester' },
  MCH_LABEL_PRINTER_01:    { vi: 'Máy in tem', zh: '桌面条码打印机', en: 'Label Printer', s_vi: 'Máy in tem', s_zh: '桌面条码打印机', s_en: 'Label Printer' },
  MCH_LASER_MARK_01:       { vi: 'Máy khắc Laser QR tự động', zh: '在线全自动激光打标机', en: 'Automatic Inline QR Laser Marker', s_vi: 'Máy khắc Laser', s_zh: '激光打标机', s_en: 'Laser Marker' },
  MCH_LOADER_IN_01:        { vi: 'Máy cấp phôi Input tự động', zh: '全自动上板机 (Loader)', en: 'Automatic PCB Magazine Loader', s_vi: 'Máy cấp phôi', s_zh: '自动上板机', s_en: 'Auto Loader' },
  MCH_MANUAL_JIG_BENCH_01: { vi: 'Khuôn test ép', zh: '台式压合测试治具', en: 'Vertical Test Jig', s_vi: 'Khuôn test ép', s_zh: '台式压合测试治具', s_en: 'Vertical Test Jig' },
  MCH_ODD_FORM_INSERTER_01: { vi: 'Máy cắm liệu tự động (có xe cấp liệu rời)', zh: '带独立供料车异形插件机', en: 'Auto Odd-Form Inserter w/ Feeder Cart', s_vi: 'Máy cắm liệu', s_zh: '异形插件机', s_en: 'Odd-Form Inserter' },
  MCH_PALLETIZER_01:       { vi: 'Robot 6 trục xếp Pallet (Palletizer)', zh: '六轴机械臂自动码垛机', en: '6-Axis Robotic Palletizer', s_vi: 'Robot xếp Pallet', s_zh: '码垛机器人', s_en: 'Palletizer Robot' },
  MCH_PALLET_WRAPPER_01:   { vi: 'Máy quấn màng Pallet tự động', zh: '全自动托盘缠绕包装机', en: 'Automatic Pallet Stretch Wrapper', s_vi: 'Máy quấn màng', s_zh: '托盘缠绕机', s_en: 'Pallet Wrapper' },
  MCH_PICK_PLACE_01:       { vi: 'Máy gắp linh kiện SMT (Pick & Place)', zh: '高速 SMT 贴片机', en: 'High-Speed SMT Pick & Place Machine', s_vi: 'Máy SMT P&P', s_zh: 'SMT 贴片机', s_en: 'SMT Pick & Place' },
  MCH_PREFLUX_AOI_01:      { vi: 'Máy AOI Pre-Flux xuyên gầm băng tải', zh: '跨线式助焊剂前 AOI 检测机', en: 'Pre-Flux Straddle Conveyor AOI', s_vi: 'AOI Pre-Flux', s_zh: '跨线 AOI', s_en: 'Pre-Flux AOI' },
  MCH_PRESS_PNEU_01:       { vi: 'Máy ép khí nén để bàn', zh: '台式精密气动压机', en: 'Benchtop Pneumatic Press', s_vi: 'Máy ép khí nén', s_zh: '气动压机', s_en: 'Pneumatic Press' },
  MCH_REFLOW_OVEN_01:      { vi: 'Lò hàn đối lưu (Reflow Oven)', zh: '八温区回流焊炉 (Reflow)', en: '8-Zone Convection Reflow Oven', s_vi: 'Lò hàn Reflow', s_zh: '回流焊炉', s_en: 'Reflow Oven' },
  MCH_RF_SHIELD_BOX_01:    { vi: 'Hộp test RF', zh: '台式RF屏蔽箱', en: 'RF Shield Box', s_vi: 'Hộp test RF', s_zh: '台式RF屏蔽箱', s_en: 'RF Shield Box' },
  MCH_ROUTER_CUT_01:       { vi: 'Máy cắt mạch tự động (Router)', zh: '在线自动分板铣切机 (Router)', en: 'Automatic PCB Depaneling Router', s_vi: 'Máy cắt mạch', s_zh: '自动分板机', s_en: 'PCB Router' },
  MCH_SCREW_ROBOT_01:      { vi: 'Máy bắt vít cánh tay Robot', zh: '机械臂自动锁螺丝单元', en: 'Robotic Arm Screwdriving Cell', s_vi: 'Robot bắt vít', s_zh: '机械臂锁螺丝', s_en: 'Robot Screw Cell' },
  MCH_SCREW_XY_01:         { vi: 'Máy bắt vít tự động trục X-Y', zh: 'X-Y 龙门式自动锁螺丝机', en: 'X-Y Gantry Auto Screwdriving Machine', s_vi: 'Máy vít X-Y', s_zh: 'X-Y 锁螺丝机', s_en: 'X-Y Screw Machine' },
  MCH_SHRINK_TUNNEL_01:    { vi: 'Lò co màng', zh: '热收缩包装炉', en: 'Shrink Tunnel', s_vi: 'Lò co màng', s_zh: '热收缩包装炉', s_en: 'Shrink Tunnel' },
  MCH_SPI_INLINE_01:       { vi: 'Máy SPI 3D', zh: '在线3D SPI检测机', en: '3D SPI Inline', s_vi: 'Máy SPI 3D', s_zh: '在线3D SPI检测机', s_en: '3D SPI Inline' },
  MCH_STENCIL_PRINT_01:    { vi: 'Máy in kem thiếc (Stencil Printer)', zh: '全自动锡膏印刷机', en: 'Automatic Solder Paste Stencil Printer', s_vi: 'Máy in kem thiếc', s_zh: '锡膏印刷机', s_en: 'Stencil Printer' },
  MCH_TEST_AUTO_01:        { vi: 'Máy Test tự động (AOI / ICT)', zh: '双工位全自动测试机 (ICT/FCT)', en: 'Dual-Bay Auto Test Station (ICT/FCT)', s_vi: 'Máy Test tự động', s_zh: '双工位测试机', s_en: 'Auto Test Station' },
  MCH_ULTRASONIC_WELD_01:  { vi: 'Hàn siêu âm', zh: '超声波塑焊机', en: 'Ultrasonic Welder', s_vi: 'Hàn siêu âm', s_zh: '超声波塑焊机', s_en: 'Ultrasonic Welder' },
  MCH_UNLOADER_OUT_01:     { vi: 'Máy thu phôi Output tự động', zh: '全自动收板机 (Unloader)', en: 'Automatic PCB Magazine Unloader', s_vi: 'Máy thu phôi', s_zh: '自动收板机', s_en: 'Auto Unloader' },
  MCH_WAVE_SOLDER_PTH_01:  { vi: 'Lò hàn sóng PTH', zh: 'PTH 波峰焊炉', en: 'PTH Wave Soldering Machine', s_vi: 'Lò hàn sóng PTH', s_zh: 'PTH 波峰焊炉', s_en: 'PTH Wave Solder' },
  MCH_XRAY_INSPECT_01:     { vi: 'Máy kiểm tra X-Ray mối hàn SMT', zh: 'SMT 焊点 X-Ray 检测机', en: 'SMT X-Ray Solder Inspection Machine', s_vi: 'Máy kiểm X-Ray', s_zh: 'X-Ray 检测机', s_en: 'X-Ray Inspection' },

  // --- OPR (3 + Batch) ---
  OPR_OPERATOR_01:        { vi: 'Nhân sự thao tác (OP)', zh: '站姿作业员 (OP)', en: 'Standing Operator (OP)', s_vi: 'OP Đứng', s_zh: '站姿 OP', s_en: 'Standing OP' },
  OPR_OPERATOR_SEATED_01: { vi: 'Nhân sự thao tác tư thế ngồi (OP Ngồi)', zh: '坐姿作业员 (OP)', en: 'Seated Operator (OP)', s_vi: 'OP Ngồi', s_zh: '坐姿 OP', s_en: 'Seated OP' },
  OPR_QC_ENGINEER_01:     { vi: 'Kỹ sư QC / Line Leader (Áo trắng + Tablet)', zh: 'QC 工程师 / 线长 (手持平板)', en: 'QC Engineer / Line Leader (Tablet)', s_vi: 'Kỹ sư QC', s_zh: 'QC 工程师', s_en: 'QC Engineer' },
  OPR_ENGINEER_QC_01:     { vi: 'Kỹ sư QC / Line Leader', zh: 'QC 工程师 / 线长', en: 'QC Engineer / Line Leader', s_vi: 'Kỹ sư QC', s_zh: 'QC 工程师', s_en: 'QC Engineer' },
  OPR_CROWD_GROUP_01:     { vi: 'Đoàn người di chuyển (Mô phỏng dòng người)', zh: '流动人群组 (人流物理仿真)', en: 'Walking Crowd Group (Pedestrian Flow)', s_vi: 'Đoàn người', s_zh: '流动人群', s_en: 'Crowd Group' },
  OPR_MULTI_LOGISTICS_01: { vi: 'OP Đa năng (Kéo Pallet thủ công)', zh: '多功能物流作业员 (手动液压搬运车)', en: 'Multi-Purpose Logistics OP (Manual Pallet Jack)', s_vi: 'OP Đa năng', s_zh: '多功能物流OP', s_en: 'Multi-Purpose OP' },
  OPR_BATCH_MULTI_01:     { vi: 'Nhiều OP (Hàng loạt)', zh: '批量作业员 (×N)', en: 'Batch Operators (×N)', s_vi: 'Nhiều OP (×N)', s_zh: '批量 OP (×N)', s_en: 'Batch OPs (×N)' },

  // --- PRD (3) ---
  PRD_FINISHED_BOX_01: { vi: 'Hộp thành phẩm hoàn chỉnh', zh: '成品彩盒包装', en: 'Finished Product Box', s_vi: 'Hộp thành phẩm', s_zh: '成品包装盒', s_en: 'Finished Box' },
  PRD_HOUSING_ASM_01:  { vi: 'Bán thành phẩm đã lắp vỏ nhôm', zh: '已装铝壳半成品', en: 'Aluminum-Housed Semi-Assembly', s_vi: 'BTP Vỏ nhôm', s_zh: '铝壳半成品', s_en: 'Housed Assembly' },
  PRD_PCBA_UNIT_01:    { vi: 'Bán thành phẩm PCBA', zh: 'PCBA 电路板组件', en: 'PCBA Electronic Module', s_vi: 'Mạch PCBA', s_zh: 'PCBA 模组', s_en: 'PCBA Unit' },

  // --- STN (12) ---
  STN_BENCH_ASM_01:     { vi: 'Bàn lắp ráp thao tác 1.5m', zh: '1.5m 工业装配操作台', en: '1.5m Assembly Workbench', s_vi: 'Bàn lắp ráp 1.5m', s_zh: '装配操作台', s_en: 'Assembly Bench' },
  STN_ESD_CHAIR_01:     { vi: 'Ghế xoay ESD có tựa lưng & Vòng chân', zh: '防静电靠背旋转椅', en: 'ESD Swivel Chair with Footring', s_vi: 'Ghế xoay ESD', s_zh: 'ESD 靠背椅', s_en: 'ESD Swivel Chair' },
  STN_ESD_STOOL_01:     { vi: 'Ghế ESD thao tác', zh: '防静电圆凳', en: 'ESD Workshop Stool', s_vi: 'Ghế đẩu ESD', s_zh: 'ESD 圆凳', s_en: 'ESD Stool' },
  STN_ESD_TABLE_01:     { vi: 'Bàn phụ ESD 2 tầng', zh: '双层防静电辅助台', en: '2-Tier ESD Auxiliary Table', s_vi: 'Bàn phụ ESD 2T', s_zh: '双层 ESD 桌', s_en: '2-Tier ESD Table' },
  STN_IONIZER_01:       { vi: 'Quạt khử tĩnh điện để bàn', zh: '台式离子风机', en: 'Benchtop Ionizer Blower', s_vi: 'Quạt Ion để bàn', s_zh: '台式离子风机', s_en: 'Bench Ionizer' },
  STN_LINE_LEADER_01:   { vi: 'Trạm điều hành Line Leader (PC MES)', zh: '线长 MES 中控工位', en: 'Line Leader MES Workstation', s_vi: 'Trạm MES', s_zh: 'MES 线长台', s_en: 'MES Station' },
  STN_LOW_ESD_STAND_01: { vi: 'Đôn thấp Inox mặt gỗ phủ ESD', zh: '矮式不锈钢木芯 ESD 垫台', en: 'Low-Profile Stainless Plywood ESD Stand', s_vi: 'Đôn thấp ESD', s_zh: '矮式 ESD 台', s_en: 'Low ESD Stand' },
  STN_PACKING_BENCH_01:    { vi: 'Bàn đóng gói cuối chuyền (Full phụ kiện)', zh: '线尾全配包装工作台', en: 'End-of-Line Packing Workbench', s_vi: 'Bàn đóng gói', s_zh: '包装工作台', s_en: 'Packing Bench' },
  STN_QC_MICROSCOPE_01:    { vi: 'Bàn QC Kính hiển vi & Đèn lúp', zh: 'QC 显微镜检测台', en: 'QC Microscope Inspection Bench', s_vi: 'Bàn QC Hiển vi', s_zh: 'QC 显微镜台', s_en: 'QC Microscope' },
  STN_SMALL_ESD_TABLE_01:  { vi: 'Bàn Inox nhỏ 2 tầng mặt ESD', zh: '不锈钢小型双层 ESD 桌', en: 'Compact 2-Tier Stainless ESD Table', s_vi: 'Bàn Inox 2T ESD', s_zh: '小型双层桌', s_en: 'Small 2-Tier ESD' },
  STN_SOLDER_FUME_HOOD_01: { vi: 'Chụp hút hàn', zh: '台式焊锡抽烟罩', en: 'Solder Fume Hood', s_vi: 'Chụp hút hàn', s_zh: '台式焊锡抽烟罩', s_en: 'Solder Fume Hood' },
  STN_SOLDER_HAND_01:      { vi: 'Trạm hàn tay có hút khói', zh: '带烟雾净化手工焊台', en: 'Manual Soldering Station w/ Fume Extractor', s_vi: 'Trạm hàn tay', s_zh: '手工焊台', s_en: 'Solder Station' },

  // --- STR (12 + Parametric) ---
  STR_BURNIN_CART_01:   { vi: 'Xe Burn-In', zh: '多层老化推车', en: 'Burn-In Cart', s_vi: 'Xe Burn-In', s_zh: '多层老化推车', s_en: 'Burn-In Cart' },
  STR_CHEM_FRIDGE_01:   { vi: 'Tủ hóa chất & kem', zh: '防爆柜与锡膏冷藏柜', en: 'Paste Fridge & Chem', s_vi: 'Tủ hóa chất & kem', s_zh: '防爆柜与锡膏冷藏柜', s_en: 'Paste Fridge & Chem' },
  STR_DRY_CABINET_01:   { vi: 'Tủ chống ẩm linh kiện ESD (Dry Cabinet)', zh: 'ESD 元器件防潮柜', en: 'ESD Dry Storage Cabinet', s_vi: 'Tủ chống ẩm ESD', s_zh: 'ESD 防潮柜', s_en: 'ESD Dry Cabinet' },
  STR_ESD_CART_01:      { vi: 'Xe đẩy kệ 3 tầng ESD', zh: '三层 ESD 物料推车', en: '3-Tier ESD Material Cart', s_vi: 'Xe đẩy 3 tầng', s_zh: '三层物料车', s_en: '3-Tier ESD Cart' },
  STR_FLOW_RACK_01:     { vi: 'Kệ Flow Rack & Đệm trung gian', zh: '流利条物料货架 (Flow Rack)', en: 'Gravity Flow Rack Buffer', s_vi: 'Kệ Flow Rack', s_zh: '流利条货架', s_en: 'Flow Rack' },
  STR_JIG_CART_01:      { vi: 'Xe đẩy kệ chứa Jig chuyên dụng', zh: '治具专用周转推车', en: 'Dedicated Jig Storage Cart', s_vi: 'Xe đẩy chứa Jig', s_zh: '治具推车', s_en: 'Jig Storage Cart' },
  STR_MAT_SHELF_01:     { vi: 'Kệ giá liệu mái nhà (1-2T)', zh: '产线人字形物料架 (1-2层)', en: 'Line-Side Material Shelf Rack (1-2T)', s_vi: 'Kệ giá liệu 1-2T', s_zh: '人字物料架', s_en: 'Material Rack' },
  STR_PALLET_RACK_01:   { vi: 'Kệ kho Selective 3 tầng (Heavy Pallet Rack)', zh: '重型三层横梁式托盘货架', en: '3-Tier Heavy Selective Pallet Rack', s_vi: 'Kệ Pallet 3 tầng', s_zh: '重型托盘货架', s_en: 'Selective Rack' },
  STR_PCB_RACK_CART_01: { vi: 'Xe đẩy rack bản mạch PCB ESD', zh: 'ESD PCB 插板周转推车', en: 'ESD PCB Slotted Rack Cart', s_vi: 'Xe đẩy PCB ESD', s_zh: 'PCB 周转车', s_en: 'PCB Rack Cart' },
  STR_SHELF_MEDIUM_01:  { vi: 'Kệ trung tải 4 tầng đựng linh kiện', zh: '四层中型元器件货架', en: '4-Tier Medium-Duty Parts Shelf', s_vi: 'Kệ trung tải 4T', s_zh: '四层中型货架', s_en: '4-Tier Shelf' },
  STR_SMD_REEL_RACK_01: { vi: 'Kệ cuộn SMD', zh: 'SMD料盘货架', en: 'SMD Reel Rack', s_vi: 'Kệ cuộn SMD', s_zh: 'SMD料盘货架', s_en: 'SMD Reel Rack' },
  STR_TOOL_CABINET_01:  { vi: 'Tủ dụng cụ cơ khí 7 ngăn có khóa', zh: '七抽带锁机械工具柜', en: '7-Drawer Lockable Tool Cabinet', s_vi: 'Tủ dụng cụ 7 ngăn', s_zh: '七抽工具柜', s_en: 'Tool Cabinet' },

  // --- VEH (9) ---
  VEH_AGV_FORK_01:      { vi: 'Xe nâng AGV tự hành', zh: '激光导引叉车式 AGV', en: 'Autonomous Forklift AGV', s_vi: 'Xe nâng AGV', s_zh: '叉车 AGV', s_en: 'Forklift AGV' },
  VEH_AGV_UNDERRIDE_01: { vi: 'Robot AGV Chui gầm nâng Kệ/Pallet', zh: '潜伏顶升式 AGV 机器人', en: 'Underride Lifting AGV Robot', s_vi: 'AGV Chui gầm', s_zh: '潜伏顶升 AGV', s_en: 'Underride AGV' },
  VEH_AMR_DECK_01:      { vi: 'Robot tự hành AMR Mặt bàn con lăn', zh: '滚筒顶面自主移动机器人 AMR', en: 'Roller-Top Autonomous AMR', s_vi: 'AMR Con lăn', s_zh: '滚筒 AMR', s_en: 'Roller Deck AMR' },
  VEH_AMR_PALLET_01:    { vi: 'Robot tự hành AMR Nâng Pallet 1.0T', zh: '1.0T 托盘举升 AMR 机器人', en: '1.0T Pallet-Lifting AMR', s_vi: 'AMR Nâng Pallet', s_zh: '托盘 AMR', s_en: 'Pallet AMR' },
  VEH_FLAT_DOLLY_01:    { vi: 'Xe đẩy tay 1 mặt nằm sát đất (OP đẩy)', zh: '单层平板手推车 (OP 手推)', en: 'Low-Profile Flat Hand Dolly', s_vi: 'Xe đẩy tay 1 mặt', s_zh: '平板手推车', s_en: 'Flat Hand Dolly' },
  VEH_FORKLIFT_ELEC_01: { vi: 'Xe nâng điện ngồi lái 1.5T', zh: '1.5T 座驾式电动叉车', en: '1.5T Seated Electric Forklift', s_vi: 'Xe nâng điện 1.5T', s_zh: '电动叉车 1.5T', s_en: 'Electric Forklift' },
  VEH_PALLET_JACK_01:   { vi: 'Xe nâng tay điện thấp (Pallet Jack)', zh: '电动托盘搬运车 (地牛)', en: 'Electric Low-Lift Pallet Jack', s_vi: 'Xe nâng tay điện', s_zh: '电动地牛', s_en: 'Pallet Jack' },
  VEH_REACH_TRUCK_01:   { vi: 'Xe nâng tầm cao lối đi hẹp (Reach Truck)', zh: '窄通道前移式高位叉车', en: 'Narrow-Aisle Reach Truck', s_vi: 'Xe nâng tầm cao', s_zh: '前移式叉车', s_en: 'Reach Truck' },
  VEH_TUGGER_TRAIN_01:  { vi: 'Xe đầu kéo vật tư (Tugger Tow Tractor)', zh: '车间物料牵引拖车头', en: 'Material Tow Tractor (Tugger)', s_vi: 'Xe đầu kéo Tugger', s_zh: '物料牵引车', s_en: 'Tugger Tractor' },

  // --- Procedural Stairs, Guardrails & Partitions (Wave 43) ---
  'st-stairs':          { vi: 'Cầu thang thép công nghiệp', s_vi: 'Thang thép', zh: '工业钢楼梯', s_zh: '钢楼梯', en: 'Industrial Steel Stairs', s_en: 'Steel Stairs' },
  'st-stairs-l':        { vi: 'Cầu thang chữ L chiếu nghỉ', s_vi: 'Thang chữ L', zh: 'L型转角楼梯', s_zh: 'L型梯', en: 'L-Shaped Stairs', s_en: 'L-Stairs' },
  'st-stairs-u':        { vi: 'Cầu thang chữ U 2 vế', s_vi: 'Thang chữ U', zh: 'U型双跑楼梯', s_zh: 'U型梯', en: 'U-Shaped Stairs', s_en: 'U-Stairs' },
  'st-stairs-seg':      { vi: 'Đoạn thang gấp khúc 1.8m', s_vi: 'Đoạn thang', zh: '1.8m折跑楼梯段', s_zh: '楼梯段', en: '1.8m Stair Flight', s_en: 'Stair Seg' },
  'st-stairs-tile':     { vi: 'Cầu thang gạch xám nhẹ', s_vi: 'Thang gạch xám', zh: '浅灰瓷砖楼梯', s_zh: '灰砖梯', en: 'Light Gray Tile Stairs', s_en: 'Tile Stairs' },
  'st-stairs-concrete': { vi: 'Cầu thang bê tông nẹp chống trượt', s_vi: 'Thang bê tông', zh: '混凝土防滑条楼梯', s_zh: '水泥梯', en: 'Concrete Nosing Stairs', s_en: 'Concrete Stairs' },
  'st-stairs-glass':    { vi: 'Cầu thang kính cường lực & Inox', s_vi: 'Thang kính inox', zh: '玻璃不锈钢楼梯', s_zh: '玻璃梯', en: 'Glass & Inox Stairs', s_en: 'Glass Stairs' },
  'st-stairs-esd':      { vi: 'Cầu thang phòng sạch ESD', s_vi: 'Thang ESD', zh: 'ESD洁净室楼梯', s_zh: 'ESD梯', en: 'Cleanroom ESD Stairs', s_en: 'ESD Stairs' },
  'st-stairs-galv':     { vi: 'Cầu thang thép mạ kẽm hở', s_vi: 'Thang mạ kẽm', zh: '镀锌钢格栅楼梯', s_zh: '格栅梯', en: 'Open Galvanized Stairs', s_en: 'Galv Stairs' },
  'st-rail-yellow':     { vi: 'Lan can thép vàng công nghiệp', s_vi: 'Lan can vàng', zh: '工业黄钢护栏', s_zh: '黄护栏', en: 'Yellow Steel Guardrail', s_en: 'Yellow Rail' },
  'st-rail-inox':       { vi: 'Lan can inox 3 thanh ngang', s_vi: 'Lan can inox', zh: '不锈钢三横杆护栏', s_zh: '不锈钢栏', en: 'Inox 3-Bar Guardrail', s_en: 'Inox Rail' },
  'st-rail-glass':      { vi: 'Lan can kính cường lực & Inox', s_vi: 'Lan can kính', zh: '玻璃不锈钢护栏', s_zh: '玻璃栏', en: 'Glass & Inox Guardrail', s_en: 'Glass Rail' },
  'st-rail-parapet':    { vi: 'Lan can tường lửng gạch xám', s_vi: 'Tường lửng gạch', zh: '浅灰瓷砖矮墙护栏', s_zh: '砖墙栏', en: 'Gray Tile Parapet Rail', s_en: 'Tile Parapet' },
  'st-rail-mesh':       { vi: 'Lan can lưới thép an toàn', s_vi: 'Lan can lưới', zh: '钢丝网安全护栏', s_zh: '网护栏', en: 'Wire Mesh Guardrail', s_en: 'Mesh Rail' },
  'st-rail-hazard':     { vi: 'Rào cảnh báo vàng-đen', s_vi: 'Rào vàng-đen', zh: '黄黑警示护栏', s_zh: '警示栏', en: 'Hazard Stripe Guardrail', s_en: 'Hazard Rail' },
  'st-part-glass':      { vi: 'Vách kính khung nhôm', s_vi: 'Vách kính', zh: '铝框玻璃隔断', s_zh: '玻璃隔断', en: 'Aluminum Glass Partition', s_en: 'Glass Wall' },
  'st-part-half':       { vi: 'Vách lửng nhôm kính', s_vi: 'Vách lửng', zh: '半高板玻璃隔断', s_zh: '半高隔断', en: 'Half Panel & Glass Wall', s_en: 'Half Wall' },
  'st-part-cubicle':    { vi: 'Vách ngăn thấp nỉ + kính', s_vi: 'Vách nỉ thấp', zh: '布艺玻璃矮隔断', s_zh: '矮隔断', en: 'Low Cubicle Screen', s_en: 'Cubicle Wall' },
  'st-part-door':       { vi: 'Vách kính kèm cửa mở', s_vi: 'Vách có cửa', zh: '带门玻璃隔断', s_zh: '玻璃门隔', en: 'Glass Partition Door', s_en: 'Glass Door' },
  'st-part-cleanroom':  { vi: 'Vách panel phòng sạch', s_vi: 'Vách panel', zh: '洁净室彩钢板隔断', s_zh: '洁净隔断', en: 'Cleanroom Panel Wall', s_en: 'Panel Wall' },
  'st-part-acoustic':   { vi: 'Vách đặc tiêu âm', s_vi: 'Vách tiêu âm', zh: '隔音实心隔断墙', s_zh: '隔音墙', en: 'Solid Acoustic Wall', s_en: 'Acoustic Wall' },
  // --- Multi-Floor Waste Chutes C1–C7 (Wave 46) ---
  'st-chute-inclined':  { vi: 'Ống trượt rác thép nghiêng', s_vi: 'Ống rác nghiêng', zh: '倾斜钢管垃圾滑道', s_zh: '斜管滑道', en: 'Inclined Steel Waste Chute', s_en: 'Inclined Chute' },
  'st-chute-vertical':  { vi: 'Ống xả rác đứng phòng sạch', s_vi: 'Ống rác đứng', zh: '洁净室立式垃圾管道', s_zh: '立式滑道', en: 'Vertical Cleanroom Chute', s_en: 'Vertical Chute' },
  'st-chute-u-trough':  { vi: 'Máng trượt rác mở chữ U', s_vi: 'Máng rác chữ U', zh: 'U型敞开式废料滑槽', s_zh: 'U型滑槽', en: 'Open U-Trough Scrap Slide', s_en: 'U-Trough Slide' },
  'st-chute-spiral':    { vi: 'Máng trượt rác xoắn ốc', s_vi: 'Máng xoắn ốc', zh: '工业螺旋垃圾滑道', s_zh: '螺旋滑道', en: 'Spiral Waste Chute', s_en: 'Spiral Chute' },
  'st-chute-hdpe':      { vi: 'Ống xả rác nhựa HDPE xếp lồng', s_vi: 'Ống HDPE vàng', zh: 'HDPE模块化套筒垃圾管', s_zh: 'HDPE管道', en: 'Modular HDPE Waste Chute', s_en: 'HDPE Chute' },
  'st-chute-dual':      { vi: 'Ống xả rác đôi phân loại', s_vi: 'Ống đôi phân loại', zh: '双道分类洁净垃圾滑道', s_zh: '双道分类', en: 'Dual Sorted Waste Chutes', s_en: 'Dual Chutes' },
  'st-chute-exterior':  { vi: 'Ống xả rác áp ngoài tường', s_vi: 'Ống ngoài tường', zh: '外墙附挂式多层垃圾管', s_zh: '外墙管道', en: 'Exterior Wall Waste Chute', s_en: 'Exterior Chute' },
  // --- Outdoor Inclined Steel Waste Chutes O1–O4 + Polyline 3D Draw (Wave 47) ---
  'st-chute-out-round':  { vi: 'O1 · Ống trượt thép tròn ngoài trời', s_vi: 'O1 Ống tròn ngoài', zh: 'O1 · 室外圆形钢滑管', s_zh: 'O1 室外圆管', en: 'O1 · Outdoor Round Steel Chute', s_en: 'O1 Outdoor Round' },
  'st-chute-out-box':    { vi: 'O2 · Ống hộp thép kín ngoài trời', s_vi: 'O2 Ống hộp ngoài', zh: 'O2 · 室外封闭方箱滑道', s_zh: 'O2 室外方管', en: 'O2 · Outdoor Box Steel Chute', s_en: 'O2 Outdoor Box' },
  'st-chute-out-canopy': { vi: 'O3 · Máng trượt mái vòm ngoài trời', s_vi: 'O3 Máng mái vòm', zh: 'O3 · 室外拱棚防雨滑槽', s_zh: 'O3 拱棚滑槽', en: 'O3 · Outdoor Canopy Slide Trough', s_en: 'O3 Canopy Slide' },
  'st-chute-out-facade': { vi: 'O4 · Ống nghiêng áp tường đa tầng', s_vi: 'O4 Áp tường chéo', zh: 'O4 · 外墙贴面多层斜管', s_zh: 'O4 贴墙斜管', en: 'O4 · Facade-Parallel Multi-Floor Chute', s_en: 'O4 Facade Chute' },
  'st-chute-out-draw':   { vi: 'Vẽ tuyến ống trượt ngoài trời (Nét 3D)', s_vi: 'Vẽ tuyến ống 3D', zh: '绘制室外斜管路径 (3D折线)', s_zh: '绘制3D管道', en: 'Draw Outdoor Chute Path (3D Line)', s_en: 'Draw 3D Chute' }
};

export const TPL_NAMES_I18N = {
  'mod-belt-conveyor-1m': { vi: 'Băng tải PVC 1m (Chi tiết cao)', zh: '1m PVC 高精皮带线', en: 'PVC Belt Conveyor 1m', s_vi: 'Băng tải PVC', s_zh: 'PVC 皮带线', s_en: 'PVC Belt Conv.' },
  'mod-belt-1m':        { vi: 'Băng tải PVC 1m (Chi tiết cao)', zh: '1m PVC 高精皮带线', en: 'PVC Belt Conveyor 1m', s_vi: 'Băng tải PVC', s_zh: 'PVC 皮带线', s_en: 'PVC Belt Conv.' },
  'mod-mat-shelf-rack': { vi: 'Kệ giá liệu mái nhà (1-2T)', zh: '产线人字形物料架 (1-2层)', en: 'Line-Side Material Shelf Rack (1-2T)', s_vi: 'Kệ giá liệu 1-2T', s_zh: '人字物料架', s_en: 'Material Rack' },
  'cv-belt-3m':         { vi: 'Băng tải PVC 3m', zh: '3m PVC 皮带线', en: 'PVC Belt Conveyor 3m' },
  'cv-belt-6m':         { vi: 'Băng tải PVC 6m', zh: '6m PVC 皮带线', en: 'PVC Belt Conveyor 6m' },
  'cv-roller-2.4m':     { vi: 'Băng tải con lăn 2.4m', zh: '2.4m 滚筒输送线', en: 'Roller Conveyor 2.4m' },
  'cv-turn-1m':         { vi: 'Bàn chuyển hướng 90°', zh: '90° 转向移栽台', en: '90° Transfer Table' },
  'mc-cnc':             { vi: 'Máy Gia công / Định hình', zh: 'CNC 精密加工机', en: 'CNC Machining Center' },
  'mc-robot-cell':      { vi: 'Cell Robot 6 bậc + Rào', zh: '六轴机器人工作站 + 围栏', en: '6-Axis Robot Cell w/ Fence' },
  'mc-aoi':             { vi: 'Máy Kiểm tra Camera AOI', zh: 'AOI 相机检测机', en: 'AOI Camera Inspector' },
  'mc-oven-9m':         { vi: 'Lò sấy hầm xuyên 9m', zh: '9m 隧道式烘炉', en: '9m Tunnel Oven' },
  'mc-packer':          { vi: 'Máy Đóng thùng Carton', zh: '自动装箱机', en: 'Auto Carton Packer' },
  'mc-plc-cab':         { vi: 'Tủ điện điều khiển PLC', zh: 'PLC 电气控制柜', en: 'PLC Control Cabinet' },
  'ws-single':          { vi: 'Bàn Lắp ráp đơn (1 CN)', zh: '单人装配工作台', en: 'Single Assembly Bench' },
  'ws-sop-rack':        { vi: 'Bàn Lắp có Khung đèn SOP', zh: '带 SOP 灯架装配台', en: 'Bench w/ SOP Light Frame' },
  'ws-qc':              { vi: 'Trạm Test & QC hoàn thiện', zh: '成品测试与 QC 工位', en: 'Final Test & QC Station' },
  'lg-rack-3t':         { vi: 'Kệ Kho Selective 3 Tầng', zh: '三层横梁式仓库货架', en: '3-Tier Selective Rack' },
  'lg-pallet':          { vi: 'Pallet Kiện hàng 1.2×1m', zh: '1.2×1m 货物托盘', en: 'Loaded Pallet 1.2×1m' },
  'lg-pallet-empty':    { vi: 'Pallet Rỗng (Xếp chồng)', zh: '空托盘 (可堆叠)', en: 'Empty Pallet (Stackable)' },
  'lg-tote-klt':        { vi: 'Thùng liệu nhựa KLT', zh: 'KLT 塑料周转箱', en: 'KLT Plastic Tote' },
  'lg-carton':          { vi: 'Thùng Carton hàng', zh: '货物纸箱', en: 'Cargo Carton Box' },
  'lg-jig-tray':        { vi: 'Khay chứa Jig', zh: '治具托盘箱', en: 'Jig Storage Tray' },
  'lg-jig-cart':        { vi: 'Xe đẩy Jig', zh: '治具推车', en: 'Jig Cart' },
  'lg-forklift':        { vi: 'Xe nâng điện Forklift', zh: '电动叉车', en: 'Electric Forklift' },
  'st-column-h':        { vi: 'Cột thép chữ H', zh: 'H型钢结构立柱', en: 'H-Beam Steel Column' },
  'st-stairs':          { vi: 'Cầu thang thép công nghiệp', s_vi: 'Thang thép', zh: '工业钢楼梯', s_zh: '钢楼梯', en: 'Industrial Steel Stairs', s_en: 'Steel Stairs' },
  'st-stairs-l':        { vi: 'Cầu thang chữ L chiếu nghỉ', s_vi: 'Thang chữ L', zh: 'L型转角楼梯', s_zh: 'L型梯', en: 'L-Shaped Stairs', s_en: 'L-Stairs' },
  'st-stairs-u':        { vi: 'Cầu thang chữ U 2 vế', s_vi: 'Thang chữ U', zh: 'U型双跑楼梯', s_zh: 'U型梯', en: 'U-Shaped Stairs', s_en: 'U-Stairs' },
  'st-stairs-seg':      { vi: 'Đoạn thang gấp khúc 1.8m', s_vi: 'Đoạn thang', zh: '1.8m折跑楼梯段', s_zh: '楼梯段', en: '1.8m Stair Flight', s_en: 'Stair Seg' },
  'st-stairs-tile':     { vi: 'Cầu thang gạch xám nhẹ', s_vi: 'Thang gạch xám', zh: '浅灰瓷砖楼梯', s_zh: '灰砖梯', en: 'Light Gray Tile Stairs', s_en: 'Tile Stairs' },
  'st-stairs-concrete': { vi: 'Cầu thang bê tông nẹp chống trượt', s_vi: 'Thang bê tông', zh: '混凝土防滑条楼梯', s_zh: '水泥梯', en: 'Concrete Nosing Stairs', s_en: 'Concrete Stairs' },
  'st-stairs-glass':    { vi: 'Cầu thang kính cường lực & Inox', s_vi: 'Thang kính inox', zh: '玻璃不锈钢楼梯', s_zh: '玻璃梯', en: 'Glass & Inox Stairs', s_en: 'Glass Stairs' },
  'st-stairs-esd':      { vi: 'Cầu thang phòng sạch ESD', s_vi: 'Thang ESD', zh: 'ESD洁净室楼梯', s_zh: 'ESD梯', en: 'Cleanroom ESD Stairs', s_en: 'ESD Stairs' },
  'st-stairs-galv':     { vi: 'Cầu thang thép mạ kẽm hở', s_vi: 'Thang mạ kẽm', zh: '镀锌钢格栅楼梯', s_zh: '格栅梯', en: 'Open Galvanized Stairs', s_en: 'Galv Stairs' },
  'st-rail-yellow':     { vi: 'Lan can thép vàng công nghiệp', s_vi: 'Lan can vàng', zh: '工业黄钢护栏', s_zh: '黄护栏', en: 'Yellow Steel Guardrail', s_en: 'Yellow Rail' },
  'st-rail-inox':       { vi: 'Lan can inox 3 thanh ngang', s_vi: 'Lan can inox', zh: '不锈钢三横杆护栏', s_zh: '不锈钢栏', en: 'Inox 3-Bar Guardrail', s_en: 'Inox Rail' },
  'st-rail-glass':      { vi: 'Lan can kính cường lực & Inox', s_vi: 'Lan can kính', zh: '玻璃不锈钢护栏', s_zh: '玻璃栏', en: 'Glass & Inox Guardrail', s_en: 'Glass Rail' },
  'st-rail-parapet':    { vi: 'Lan can tường lửng gạch xám', s_vi: 'Tường lửng gạch', zh: '浅灰瓷砖矮墙护栏', s_zh: '砖墙栏', en: 'Gray Tile Parapet Rail', s_en: 'Tile Parapet' },
  'st-rail-mesh':       { vi: 'Lan can lưới thép an toàn', s_vi: 'Lan can lưới', zh: '钢丝网安全护栏', s_zh: '网护栏', en: 'Wire Mesh Guardrail', s_en: 'Mesh Rail' },
  'st-rail-hazard':     { vi: 'Rào cảnh báo vàng-đen', s_vi: 'Rào vàng-đen', zh: '黄黑警示护栏', s_zh: '警示栏', en: 'Hazard Stripe Guardrail', s_en: 'Hazard Rail' },
  'st-part-glass':      { vi: 'Vách kính khung nhôm', s_vi: 'Vách kính', zh: '铝框玻璃隔断', s_zh: '玻璃隔断', en: 'Aluminum Glass Partition', s_en: 'Glass Wall' },
  'st-part-half':       { vi: 'Vách lửng nhôm kính', s_vi: 'Vách lửng', zh: '半高板玻璃隔断', s_zh: '半高隔断', en: 'Half Panel & Glass Wall', s_en: 'Half Wall' },
  'st-part-cubicle':    { vi: 'Vách ngăn thấp nỉ + kính', s_vi: 'Vách nỉ thấp', zh: '布艺玻璃矮隔断', s_zh: '矮隔断', en: 'Low Cubicle Screen', s_en: 'Cubicle Wall' },
  'st-part-door':       { vi: 'Vách kính kèm cửa mở', s_vi: 'Vách có cửa', zh: '带门玻璃隔断', s_zh: '玻璃门隔', en: 'Glass Partition Door', s_en: 'Glass Door' },
  'st-part-cleanroom':  { vi: 'Vách panel phòng sạch', s_vi: 'Vách panel', zh: '洁净室彩钢板隔断', s_zh: '洁净隔断', en: 'Cleanroom Panel Wall', s_en: 'Panel Wall' },
  'st-part-acoustic':   { vi: 'Vách đặc tiêu âm', s_vi: 'Vách tiêu âm', zh: '隔音实心隔断墙', s_zh: '隔音墙', en: 'Solid Acoustic Wall', s_en: 'Acoustic Wall' },
  'st-chute-inclined':  { vi: 'Ống trượt rác thép nghiêng', s_vi: 'Ống rác nghiêng', zh: '倾斜钢管垃圾滑道', s_zh: '斜管滑道', en: 'Inclined Steel Waste Chute', s_en: 'Inclined Chute' },
  'st-chute-vertical':  { vi: 'Ống xả rác đứng phòng sạch', s_vi: 'Ống rác đứng', zh: '洁净室立式垃圾管道', s_zh: '立式滑道', en: 'Vertical Cleanroom Chute', s_en: 'Vertical Chute' },
  'st-chute-u-trough':  { vi: 'Máng trượt rác mở chữ U', s_vi: 'Máng rác chữ U', zh: 'U型敞开式废料滑槽', s_zh: 'U型滑槽', en: 'Open U-Trough Scrap Slide', s_en: 'U-Trough Slide' },
  'st-chute-spiral':    { vi: 'Máng trượt rác xoắn ốc', s_vi: 'Máng xoắn ốc', zh: '工业螺旋垃圾滑道', s_zh: '螺旋滑道', en: 'Spiral Waste Chute', s_en: 'Spiral Chute' },
  'st-chute-hdpe':      { vi: 'Ống xả rác nhựa HDPE xếp lồng', s_vi: 'Ống HDPE vàng', zh: 'HDPE模块化套筒垃圾管', s_zh: 'HDPE管道', en: 'Modular HDPE Waste Chute', s_en: 'HDPE Chute' },
  'st-chute-dual':      { vi: 'Ống xả rác đôi phân loại', s_vi: 'Ống đôi phân loại', zh: '双道分类洁净垃圾滑道', s_zh: '双道分类', en: 'Dual Sorted Waste Chutes', s_en: 'Dual Chutes' },
  'st-chute-exterior':  { vi: 'Ống xả rác áp ngoài tường', s_vi: 'Ống ngoài tường', zh: '外墙附挂式多层垃圾管', s_zh: '外墙管道', en: 'Exterior Wall Waste Chute', s_en: 'Exterior Chute' },
  'st-chute-out-round':  { vi: 'O1 · Ống trượt thép tròn ngoài trời', s_vi: 'O1 Ống tròn ngoài', zh: 'O1 · 室外圆形钢滑管', s_zh: 'O1 室外圆管', en: 'O1 · Outdoor Round Steel Chute', s_en: 'O1 Outdoor Round' },
  'st-chute-out-box':    { vi: 'O2 · Ống hộp thép kín ngoài trời', s_vi: 'O2 Ống hộp ngoài', zh: 'O2 · 室外封闭方箱滑道', s_zh: 'O2 室外方管', en: 'O2 · Outdoor Box Steel Chute', s_en: 'O2 Outdoor Box' },
  'st-chute-out-canopy': { vi: 'O3 · Máng trượt mái vòm ngoài trời', s_vi: 'O3 Máng mái vòm', zh: 'O3 · 室外拱棚防雨滑槽', s_zh: 'O3 拱棚滑槽', en: 'O3 · Outdoor Canopy Slide Trough', s_en: 'O3 Canopy Slide' },
  'st-chute-out-facade': { vi: 'O4 · Ống nghiêng áp tường đa tầng', s_vi: 'O4 Áp tường chéo', zh: 'O4 · 外墙贴面多层斜管', s_zh: 'O4 贴墙斜管', en: 'O4 · Facade-Parallel Multi-Floor Chute', s_en: 'O4 Facade Chute' },
  'st-chute-out-draw':   { vi: 'Vẽ tuyến ống trượt ngoài trời (Nét 3D)', s_vi: 'Vẽ tuyến ống 3D', zh: '绘制室外斜管路径 (3D折线)', s_zh: '绘制3D管道', en: 'Draw Outdoor Chute Path (3D Line)', s_en: 'Draw 3D Chute' },
  'st-door':            { vi: 'Cửa đi 1 cánh', zh: '单开人行门', en: 'Single Access Door' },
  'st-roller-door':     { vi: 'Cửa cuốn lớn xe nâng', zh: '叉车大型卷帘门', en: 'Forklift Roller Door' },
  'st-window':          { vi: 'Cửa sổ kính', zh: '工业玻璃窗', en: 'Glass Window' }
};

export const PROJECT_TPL_I18N = {
  'ems-3floor-megafactory': {
    vi: { name: 'Nhà Máy Điện Tử 3 Tầng (10 Chuyền SMT)', desc: 'Tầng 3: 10 chuyền SMT hồi Jig ngang 90° · Tầng 2: 5 đại chuyền PTH → Hàn sóng → AS → Điểm keo → Test 2 máy → Đóng gói Carton/Pallet · Tầng 1: Kho kệ Selective & 4 cửa Dock' },
    zh: { name: '三层电子智造工厂（10条SMT产线）', desc: '三层：10条SMT四角90°回流产线 · 二层：5条PTH波峰焊→装配→双道点胶→双机测试→装箱码垛综合线 · 一层：立体货架仓库与4出货月台' },
    en: { name: '3-Floor Electronics Megafactory (10 SMT Lines)', desc: 'F3: 10 closed-loop 90° SMT lines · F2: 5 balanced PTH → Wave Solder → AS → Glue → Dual Test → Carton/Pallet lines · F1: Selective Rack Warehouse & 4 Shipping Docks' }
  },
  'custom-free': {
    vi: { name: 'Tự xây mặt bằng từ số 0', desc: 'Đất trống hoàn toàn — tự kéo vẽ sàn gạch/epoxy/tôn nhám, xây tường, thêm tầng' },
    zh: { name: '从零自建场地布局', desc: '全空白网格 — 自由绘制地砖/防静电环氧/防滑金属地面、围墙与多层结构' },
    en: { name: 'Blank Floorplan from Scratch', desc: 'Empty canvas — draw tile/ESD epoxy/metal slabs, walls, 5S zones, and multiple floors freely' }
  }
};

export const DOMAIN_I18N = {
  factory:    { vi: 'Nhà xưởng',  zh: '工业厂房', en: 'Factory' },
  warehouse:  { vi: 'Kho bãi',    zh: '仓储物流', en: 'Warehouse' },
  office:     { vi: 'Văn phòng',  zh: '办公区',   en: 'Office' },
  furniture:  { vi: 'Nội thất',   zh: '家具设施', en: 'Furniture' },
  mechanical: { vi: 'Cơ khí',     zh: '机械设备', en: 'Mechanical' },
  mep:        { vi: 'Điện / MEP', zh: '机电 MEP', en: 'Electrical / MEP' },
  retail:     { vi: 'Cửa hàng',   zh: '展厅门店', en: 'Retail' }
};

export const MOUNT_I18N = {
  floor:   { vi: 'Đặt trên sàn', zh: '地面放置', en: 'Floor Mounted' },
  wall:    { vi: 'Bám tường',    zh: '贴墙安装', en: 'Wall Mounted' },
  ceiling: { vi: 'Treo trần',    zh: '吊顶安装', en: 'Ceiling Hung' }
};

export const JIG_TYPE_I18N = {
  JIG_ASM_TRAY_01:     { vi: { name: 'Khay đen ESD', shortName: 'Khay đen ESD', desc: 'Khay đen lắp ráp' }, zh: { name: '黑色 ESD 装配托盘', shortName: 'ESD 托盘', desc: '装配用黑色防静电托盘' }, en: { name: 'Black ESD Tray', shortName: 'ESD Tray', desc: 'Black ESD assembly carrier tray' } },
  JIG_CARRIER_01:      { vi: { name: 'Jig lò hàn nhỏ', shortName: 'Jig lò nhỏ', desc: 'Jig nhỏ hồi gầm' }, zh: { name: '小型过炉治具', shortName: '小型治具', desc: '底层回流用小型载具' }, en: { name: 'Compact Solder Jig', shortName: 'Small Jig', desc: 'Compact under-return carrier jig' } },
  JIG_SMT_OVEN_01:     { vi: { name: 'Jig lò lớn SMT', shortName: 'Jig lò SMT', desc: 'Jig SMT hồi vòng chữ nhật' }, zh: { name: 'SMT 大型过炉治具', shortName: 'SMT 治具', desc: 'SMT 矩形水平闭环回流载具' }, en: { name: 'Large SMT Oven Jig', shortName: 'SMT Jig', desc: 'Large SMT closed-loop oven pallet' } },
  JIG_TEST_FIXTURE_01: { vi: { name: 'Jig Test ICT/FCT', shortName: 'Jig Test', desc: 'Jig qua máy Test' }, zh: { name: 'ICT/FCT 测试治具', shortName: '测试治具', desc: '自动测试机专用治具' }, en: { name: 'ICT/FCT Test Jig', shortName: 'Test Jig', desc: 'Dedicated ICT/FCT test fixture' } }
};

export const RAIL_DEV_I18N = {
  start_button:   { vi: { name: 'Nút ấn START', shortName: 'Nút START', desc: 'OP đặt phôi lên Jig xong bấm START để thả chạy' }, zh: { name: 'START 启动按钮', shortName: 'START 钮', desc: '作业员放板到治具后按 START 放行' }, en: { name: 'START Push Button', shortName: 'START Btn', desc: 'OP loads part onto Jig and presses START to release' } },
  stop_sensor:    { vi: { name: 'Cảm biến dừng', shortName: 'CB Dừng', desc: 'Chạm cảm biến để dừng Jig hoặc dừng đoạn băng' }, zh: { name: '停止传感器', shortName: '停止感应', desc: '触发后停止单个治具或整段皮带' }, en: { name: 'Stop Sensor', shortName: 'Stop Sens.', desc: 'Stops passing Jig or conveyor segment on trigger' } },
  trigger_sensor: { vi: { name: 'Cảm biến kích chạy', shortName: 'CB Chạy', desc: 'Chạm cảm biến tự kích chạy băng tải / thả chốt' }, zh: { name: '触发启动传感器', shortName: '启动感应', desc: '触发后自动启动输送线 / 放行阻挡' }, en: { name: 'Run Trigger Sensor', shortName: 'Run Sens.', desc: 'Auto-triggers conveyor run / releases hold on contact' } }
};

export const MOUNTED_ACC_I18N = {
  screw:        { vi: { name: 'Máy bắt vít treo', shortName: 'Máy vít', desc: 'Máy bắt vít treo cân bằng — kéo trượt dọc băng tải trên 3D' }, zh: { name: '悬挂式电动螺丝刀', shortName: '悬吊电批', desc: '平衡器悬吊电批 — 可在 3D 沿线拖动位置' }, en: { name: 'Suspended Screwdriver', shortName: 'Screwdriver', desc: 'Balancer-hung screwdriver — drag along belt in 3D' } },
  esd_bin:      { vi: { name: 'Hộp linh kiện ESD', shortName: 'Hộp ESD', desc: 'Hộp ESD gắn kẹp đơn — kéo trượt dọc băng tải trên 3D' }, zh: { name: 'ESD 元件料盒', shortName: 'ESD 料盒', desc: '卡装防静电料盒 — 可在 3D 沿线拖动位置' }, en: { name: 'ESD Parts Bin', shortName: 'ESD Bin', desc: 'Clip-on ESD parts bin — drag along belt in 3D' } },
  tray:         { vi: { name: 'Khay liệu', shortName: 'Khay liệu', desc: 'Khay nhựa đựng liệu gắn cạnh — kéo trượt dọc băng tải trên 3D' }, zh: { name: '线边物料托盘', shortName: '物料托盘', desc: '侧挂式塑料物料托盘 — 可在 3D 沿线拖动位置' }, en: { name: 'Material Tray', shortName: 'Mat. Tray', desc: 'Side-mounted material tray — drag along belt in 3D' } },
  ionizer_bar:  { vi: { name: 'Quạt Ion dài', shortName: 'Ion dài', desc: 'Thanh quạt Ion 3 cánh treo cao — kéo trượt dọc chuyền trên 3D' }, zh: { name: '长条三风扇离子风机', shortName: '长离子风机', desc: '高挂式三头离子风棒 — 可在 3D 沿线拖动位置' }, en: { name: 'Overhead Ionizer Bar', shortName: 'Long Ionizer', desc: 'Overhead 3-fan ionizer bar — drag along line in 3D' } },
  ionizer_mini: { vi: { name: 'Quạt Ion nhỏ', shortName: 'Ion nhỏ', desc: 'Quạt Ion khử tĩnh điện loại nhỏ gắn cạnh băng — kéo trượt dọc chuyền trên 3D' }, zh: { name: '小型线边离子风机', shortName: '小离子风机', desc: '线边小型除静电离子风机 — 可在 3D 沿线拖动位置' }, en: { name: 'Compact Side Ionizer', shortName: 'Mini Ionizer', desc: 'Compact side-mounted ESD ionizer — drag along line in 3D' } }
};

export const ACC_ROW_I18N = {
  shelf:     { vi: 'Thái bản thao tác', s_vi: 'Thái bản',   zh: '线边工作台板', s_zh: '台板',     en: 'Side Work Shelf', s_en: 'Work Shelf' },
  trough:    { vi: 'Rãnh 10cm',         s_vi: 'Rãnh',       zh: '10cm 物料槽',  s_zh: '料槽',     en: '10cm Parts Trough', s_en: 'Trough' },
  guide:     { vi: 'Thanh chắn',        s_vi: 'Thanh chắn', zh: '侧边护栏',     s_zh: '护栏',     en: 'Side Guide Rail', s_en: 'Guide Rail' },
  sop:       { vi: 'Thanh SOP',         s_vi: 'Thanh SOP',  zh: 'SOP 看板架',   s_zh: 'SOP 架',   en: 'SOP Holder Bar', s_en: 'SOP Bar' },
  endSensor: { vi: 'CB cuối băng',      s_vi: 'CB cuối',    zh: '末端到位感应', s_zh: '末端感应', en: 'End Photo Sensor', s_en: 'End Sensor' },
  lamp:       { vi: 'Đèn LED',           s_vi: 'Đèn LED',       zh: 'LED 照明灯',     s_zh: 'LED 灯',   en: 'Overhead LED',    s_en: 'LED Lamp' },
  andon:      { vi: 'Đèn báo',           s_vi: 'Đèn báo',       zh: '安灯三色塔',     s_zh: '安灯',     en: 'Andon Tower',     s_en: 'Andon' },
  coolingFan: { vi: 'Quạt hạ nhiệt',     s_vi: 'Quạt hạ nhiệt', zh: '风冷降温风扇组', s_zh: '风冷风扇', en: 'Cooling Fan Bank', s_en: 'Cooling Fans' }
};

export const CONV_GROUP_I18N = {
  cnv_jig_xfer_cross:   { vi: 'Băng tải chuyển Jig ngang 90°', zh: '90° 横向移栽治具线', en: '90° Cross Jig Transfer' },
  cnv_jig_return_horiz: { vi: 'Băng tải hồi Jig dọc (SMT)',    zh: 'SMT 水平纵向回流线', en: 'Horizontal Jig Return (SMT)' },
  cnv_jig_return:       { vi: 'Băng tải hồi Jig',              zh: '治具回流输送线',     en: 'Jig Return Conveyor' },
  cnv_pth_chain:        { vi: 'Băng tải PTH 2 dây xích',       zh: 'PTH 双链条输送线',   en: 'PTH Dual-Chain Conveyor' },
  cnv_wheel_manual:     { vi: 'Băng tải bánh xe đen (Đẩy tay)', zh: '手动黑色滚轮线',     en: 'Manual Black-Wheel Conveyor' },
  cnv_ball_transfer:    { vi: 'Bàn băng tải bi lăn (Đẩy tay)',  zh: '手动万向滚珠台',     en: 'Manual Ball Transfer Table' },
  jig_lifter:           { vi: 'Bàn nâng hạ Lifter Jig',         zh: '治具回流升降机',     en: 'Jig Return Lifter' },
  cnv_curve:            { vi: 'Băng tải cong',                  zh: '转弯输送机',         en: 'Curved Conveyor' },
  cnv_roller:           { vi: 'Băng tải con lăn',               zh: '滚筒输送线',         en: 'Roller Conveyor' },
  cnv_double:           { vi: 'Băng tải 2 tầng',                zh: '双层输送线',         en: 'Double-Deck Conveyor' },
  cnv_mesh:             { vi: 'Băng tải lưới',                  zh: '网带输送线',         en: 'Mesh Belt Conveyor' },
  cnv_belt:             { vi: 'Băng tải phẳng',                 zh: '平面皮带输送线',     en: 'Flat Belt Conveyor' }
};

export const OP_PRESET_I18N = {
  esd_bin:        { vi: { label: '+ Hộp linh kiện nhỏ', desc: '42×30cm · Vừa rãnh & thái bản' }, zh: { label: '+ 小型 ESD 料盒', desc: '42×30cm · 适配料槽与台板' }, en: { label: '+ Small ESD Bin', desc: '42×30cm · Fits trough & shelf' } },
  esd_tray:       { vi: { label: '+ Khay nhựa đựng liệu', desc: '48×36cm · Đặt thái bản / bàn' }, zh: { label: '+ 塑料物料托盘', desc: '48×36cm · 放置台板 / 工作台' }, en: { label: '+ Plastic ESD Tray', desc: '48×36cm · Fits shelf / bench' } },
  jig_tray:       { vi: { label: '+ Khay chứa Jig', desc: '48×36cm · Tự gán loại Jig' }, zh: { label: '+ 治具专用托盘', desc: '48×36cm · 自动设为治具类' }, en: { label: '+ Jig Storage Tray', desc: '48×36cm · Auto-tagged Jig' } },
  klt_tote:       { vi: { label: '+ Thùng liệu KLT', desc: '60×40cm · Xếp chồng được' }, zh: { label: '+ KLT 标准周转箱', desc: '60×40cm · 支持堆叠' }, en: { label: '+ KLT Plastic Tote', desc: '60×40cm · Stackable' } },
  carton_box:     { vi: { label: '+ Thùng Carton', desc: '60×40cm · Đóng gói / chứa hàng' }, zh: { label: '+ 包装纸箱', desc: '60×40cm · 成品装箱' }, en: { label: '+ Carton Box', desc: '60×40cm · Packing / storage' } },
  pallet_plastic: { vi: { label: '+ Pallet Nhựa (Xe nâng/AMR)', desc: '1.2×1.0m · Gán P1 cho AGV/AMR lấy' }, zh: { label: '+ 塑料托盘 (叉车/AMR)', desc: '1.2×1.0m · 设 P1 供 AGV/AMR 取走' }, en: { label: '+ HDPE Pallet (Forklift/AMR)', desc: '1.2×1.0m · Label P1 for AGV/AMR' } },
  pallet_wood:    { vi: { label: '+ Pallet Gỗ ISO (Xe nâng)', desc: '1.2×1.0m · 4 hướng đút càng nâng' }, zh: { label: '+ ISO 木托盘 (叉车)', desc: '1.2×1.0m · 四向进叉' }, en: { label: '+ ISO Wood Pallet (Forklift)', desc: '1.2×1.0m · 4-way fork entry' } },
  pallet_cage:    { vi: { label: '+ Pallet Lồng thép', desc: '1.2×1.0×0.9m · Lồng lưới chứa hàng' }, zh: { label: '+ 钢网仓库笼', desc: '1.2×1.0×0.9m · 金属网笼' }, en: { label: '+ Steel Mesh Cage Pallet', desc: '1.2×1.0×0.9m · Mesh cage container' } },
  esd_cart:       { vi: { label: '+ Xe đẩy khay ESD', desc: '90×60cm · Đặt cạnh OP' }, zh: { label: '+ ESD 三层物料车', desc: '90×60cm · 放置工位旁' }, en: { label: '+ 3-Tier ESD Cart', desc: '90×60cm · Placed beside OP' } }
};

export const MARKING_NAMES_I18N = {
  yellow_zone:         { vi: 'Vạch vàng (Khu chuyền / thiết bị)', zh: '黄线（产线 / 设备区域）', en: 'Yellow Line (Production / Equipment)', s_vi: 'Vàng (Thiết bị/Xe)', s_zh: '黄线 (设备/产线)', s_en: 'Yellow (Line/Equip)' },
  yellow_esd:          { vi: 'Vạch vàng ESD (Chống tĩnh điện)', zh: 'ESD 黄线（防静电区）', en: 'Yellow ESD (ESD Protected Area)', s_vi: 'Vàng ⚡ ESD', s_zh: '黄线 ⚡ ESD', s_en: 'Yellow ⚡ ESD' },
  red_white_keepclear: { vi: 'Vạch đỏ-trắng (Giữ trống / PCCC)', zh: '红白斜纹（禁占 / 消防区）', en: 'Red-White Stripe (Keep Clear / Fire)', s_vi: 'Đỏ-Trắng (Cấm chắn)', s_zh: '红白 (禁占区)', s_en: 'Red-White (Keep Clear)' },
  yellow_black_hazard: { vi: 'Vạch vàng-đen (Nguy hiểm)', zh: '黄黑斜纹（危险警告区）', en: 'Yellow-Black Stripe (Hazard Area)', s_vi: 'Vàng-Đen (Nguy hiểm)', s_zh: '黄黑 (危险区)', s_en: 'Yellow-Black (Hazard)' },
  green_ok_wip_fg:     { vi: 'Vạch xanh lá (OK / WIP / FG)', zh: '绿线（良品 / WIP / 成品）', en: 'Green Line (OK / WIP / FG)', s_vi: 'Xanh lá (OK/WIP/FG)', s_zh: '绿线 (OK/WIP/FG)', s_en: 'Green (OK/WIP/FG)' },
  red_ng:              { vi: 'Vạch đỏ (NG / Phế phẩm)', zh: '红线（不良品 / 返工区）', en: 'Red Line (NG / Rework)', s_vi: 'Đỏ (NG/Phế phẩm)', s_zh: '红线 (NG/不良)', s_en: 'Red (NG/Rework)' },
  orange_hold_qc:      { vi: 'Vạch cam (Chờ kiểm tra)', zh: '橙线（待检区）', en: 'Orange Line (Inspection Hold)', s_vi: 'Cam (Chờ kiểm tra)', s_zh: '橙线 (待检区)', s_en: 'Orange (QC Hold)' },
  rubber_mat:          { vi: 'Thảm chống trượt', zh: '防滑橡胶垫', en: 'Anti-Slip Mat', s_vi: 'Thảm chống trượt', s_zh: '防滑橡胶垫', s_en: 'Anti-Slip Mat' }
};

export const ASSET_NAMES = ASSET_NAMES_I18N;
export const MARKING_NAMES = MARKING_NAMES_I18N;
