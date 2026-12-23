// ==========================================================================
// Hệ thống Icon Vector SVG chuẩn (Nét mảnh 1.75px, chạy 100% Offline)
// ==========================================================================

const S = (body) =>
  `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  cube: S('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>'),
  layers: S('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
  grid: S('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>'),
  layout: S('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>'),
  play: S('<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/>'),
  pause: S('<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>'),
  step: S('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>'),
  reset: S('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/>'),
  undo: S('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: S('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  shield: S('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
  settings: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  plus: S('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'),
  minus: S('<line x1="5" y1="12" x2="19" y2="12"/>'),
  trash: S('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  rotate: S('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>'),
  copy: S('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  sliders: S('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>'),
  chevronDown: S('<polyline points="6 9 12 15 18 9"/>'),
  chevronUp: S('<polyline points="18 15 12 9 6 15"/>'),
  workflow: S('<rect x="3" y="3" width="6" height="5" rx="1.5"/><rect x="15" y="16" width="6" height="5" rx="1.5"/><rect x="15" y="3" width="6" height="5" rx="1.5"/><path d="M6 8v5a2 2 0 0 0 2 2h7"/><line x1="9" y1="5.5" x2="15" y2="5.5"/>'),
  chart: S('<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'),
  box: S('<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>'),
  wrench: S('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'),
  user: S('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  flask: S('<path d="M9 3h6"/><path d="M10 3v5.5L4.8 18.2A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.8L14 8.5V3"/>'),
  check: S('<polyline points="20 6 9 17 4 12"/>'),
  x: S('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
  alert: S('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
  zoom: S('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>'),
  download: S('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
  upload: S('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>'),
  eye: S('<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'),
  route: S('<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>'),
  alignLeft: S('<line x1="4" y1="4" x2="4" y2="20"/><rect x="8" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>'),
  alignCenter: S('<line x1="12" y1="4" x2="12" y2="20"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="7" y="14" width="10" height="4" rx="1"/>'),
  alignRight: S('<line x1="20" y1="4" x2="20" y2="20"/><rect x="4" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>'),
  distribute: S('<line x1="4" y1="4" x2="4" y2="20"/><line x1="20" y1="4" x2="20" y2="20"/><rect x="9" y="6" width="6" height="12" rx="1"/>'),
  hand: S('<path d="M18 11V6a2 2 0 0 0-4 0v4"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M6 14v-1a2 2 0 0 0-4 0v3a7 7 0 0 0 14 0v-5a2 2 0 0 0-4 0"/>'),
  arrowRight: S('<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>'),
  diamond: S('<polygon points="12 3 21 12 12 21 3 12 12 3"/>'),
  triangle: S('<polygon points="12 4 21 19 3 19 12 4"/>'),
  circle: S('<circle cx="12" cy="12" r="9"/>'),
  square: S('<rect x="4" y="4" width="16" height="16" rx="2"/>'),
  refresh: S('<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>'),
  stopper: S('<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/>'),
  menu: S('<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  move: S('<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/>'),
  stack: S('<rect x="4" y="14" width="16" height="6" rx="1.5"/><rect x="6" y="8" width="12" height="5" rx="1.5"/><polyline points="12 2 12 6"/>'),
  tag: S('<path d="M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z"/><circle cx="7" cy="7" r="1.5" fill="currentColor" stroke="none"/>'),
  clock: S('<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/>'),
  speed: S('<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'),
  spark: S('<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/>'),
  sun: S('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),
  moon: S('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  wall: S('<rect x="3" y="4" width="18" height="16" rx="1"/><line x1="3" y1="9.5" x2="21" y2="9.5"/><line x1="3" y1="14.5" x2="21" y2="14.5"/><line x1="12" y1="4" x2="12" y2="9.5"/><line x1="8" y1="9.5" x2="8" y2="14.5"/><line x1="16" y1="9.5" x2="16" y2="14.5"/><line x1="12" y1="14.5" x2="12" y2="20"/>'),
  room: S('<path d="M3 10 12 3l9 7v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10Z"/><path d="M9 22V12h6v10"/>'),
  roof: S('<path d="M2.5 11.5 12 4l9.5 7.5"/><path d="M5 10v9h14v-9"/><line x1="2.5" y1="11.5" x2="21.5" y2="11.5"/>'),
  ruler: S('<path d="M21.3 8.7 8.7 21.3a1 1 0 0 1-1.4 0l-4.6-4.6a1 1 0 0 1 0-1.4L15.3 2.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4Z"/><path d="m7.5 10.5 2 2"/><path d="m10.5 7.5 2 2"/><path d="m13.5 4.5 2 2"/>'),
  pencil: S('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>'),
  search: S('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
  link: S('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  grip: S('<circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none"/>'),
  dockLeft: S('<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/><rect x="4.5" y="6" width="3" height="12" rx="0.6" fill="currentColor" stroke="none"/>'),
  dockRight: S('<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="15" y1="4" x2="15" y2="20"/><rect x="16.5" y="6" width="3" height="12" rx="0.6" fill="currentColor" stroke="none"/>'),
  cursor: S('<path d="m4 3 7 17 2.5-6.5L20 11Z"/>'),
  chevronRight: S('<polyline points="9 18 15 12 9 6"/>'),
  chevronLeft: S('<polyline points="15 18 9 12 15 6"/>'),
  cpu: S('<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="0.8"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>'),
  share: S('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>'),
  lock: S('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  globe: S('<circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a14.5 14.5 0 0 0 0 18 14.5 14.5 0 0 0 0-18"/>'),
  balance: S('<line x1="12" y1="3" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="4" y1="7" x2="20" y2="7"/><path d="M5 7 2.5 13.5a3 3 0 0 0 5 0L5 7Z"/><path d="M19 7l-2.5 6.5a3 3 0 0 0 5 0L19 7Z"/>'),
  bolt: S('<polygon points="13 2 4 14 12 14 11 22 20 10 12 10 13 2"/>'),
  partBatchOp: S('<circle cx="6.5" cy="7.5" r="2.2"/><path d="M2.5 19v-2a3 3 0 0 1 3-3h2"/><circle cx="17.5" cy="7.5" r="2.2"/><path d="M21.5 19v-2a3 3 0 0 0-3-3h-2"/><circle cx="12" cy="6.2" r="2.6"/><path d="M7.8 20v-2.4a3.4 3.4 0 0 1 3.4-3.4h1.6a3.4 3.4 0 0 1 3.4 3.4V20"/>'),

  // Technical 2D icons for factory & building items
  partConveyor: S('<rect x="2" y="9" width="20" height="5" rx="2.5"/><circle cx="5.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="18.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><line x1="5" y1="14" x2="5" y2="20"/><line x1="19" y1="14" x2="19" y2="20"/>'),
  partReturnConveyor: S('<rect x="3" y="13" width="18" height="4" rx="2"/><line x1="6" y1="17" x2="6" y2="20"/><line x1="18" y1="17" x2="18" y2="20"/><path d="M16 7H7l2.5-2.5M7 7l2.5 2.5"/>'),
  partLifter: S('<rect x="4" y="17" width="16" height="3" rx="1"/><rect x="6" y="7" width="12" height="2.5" rx="1"/><path d="M12 10v6m0-6-2.5 2.5M12 10l2.5 2.5"/>'),
  partBench: S('<rect x="3" y="8" width="18" height="3" rx="1"/><line x1="5" y1="11" x2="5" y2="20"/><line x1="19" y1="11" x2="19" y2="20"/><line x1="5" y1="15.5" x2="19" y2="15.5"/>'),
  partTestMachine: S('<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="7" y="7" width="10" height="5" rx="1"/><path d="M8 16h8M12 14v4"/>'),
  partOperator: S('<circle cx="12" cy="6.5" r="3"/><path d="M6 20v-2.5a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V20"/><path d="M9 14.5 12 17l3-2.5"/>'),
  partForklift: S('<rect x="3" y="10" width="9" height="7" rx="1.5"/><path d="M12 5v12h7"/><line x1="12" y1="15" x2="21" y2="15"/><circle cx="6" cy="18.5" r="2"/><circle cx="13" cy="18.5" r="2"/>'),
  partPalletJack: S('<path d="M5 5v9"/><line x1="3.5" y1="5" x2="6.5" y2="5"/><rect x="4" y="12" width="5" height="5" rx="1"/><path d="M9 15.5h12"/><circle cx="6.5" cy="18.5" r="1.6"/><circle cx="18.5" cy="17.5" r="1.3"/>'),
  partAgv: S('<rect x="3" y="11" width="18" height="6" rx="2"/><ellipse cx="12" cy="10" rx="5" ry="1.6"/><circle cx="7" cy="18.5" r="1.6"/><circle cx="17" cy="18.5" r="1.6"/><line x1="6" y1="14" x2="18" y2="14"/>'),
  partAmr: S('<rect x="4" y="13" width="16" height="5" rx="2"/><rect x="5" y="7" width="14" height="6" rx="1"/><line x1="7" y1="7" x2="7" y2="5.5"/><line x1="17" y1="7" x2="17" y2="5.5"/><circle cx="7.5" cy="19.3" r="1.4"/><circle cx="16.5" cy="19.3" r="1.4"/>'),
  partRack: S('<line x1="4" y1="4" x2="4" y2="20"/><line x1="20" y1="4" x2="20" y2="20"/><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12.5" x2="20" y2="12.5"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  partPallet: S('<rect x="2.5" y="9" width="19" height="2.6" rx="0.5"/><rect x="2.5" y="16" width="19" height="2.4" rx="0.5"/><rect x="3.5" y="11.6" width="3" height="4.4"/><rect x="10.5" y="11.6" width="3" height="4.4"/><rect x="17.5" y="11.6" width="3" height="4.4"/>'),
  partCagePallet: S('<rect x="3" y="6" width="18" height="10" rx="1"/><line x1="7.5" y1="6" x2="7.5" y2="16"/><line x1="12" y1="6" x2="12" y2="16"/><line x1="16.5" y1="6" x2="16.5" y2="16"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="3" y1="13.5" x2="21" y2="13.5"/><rect x="3.5" y="16" width="3" height="3"/><rect x="17.5" y="16" width="3" height="3"/>'),
  partTote: S('<path d="M4 8h16l-1.5 11h-13Z"/><path d="M3 8h18"/><line x1="9" y1="12" x2="15" y2="12"/>'),
  partStopper: S('<rect x="5" y="15" width="14" height="4" rx="1"/><line x1="12" y1="15" x2="12" y2="7"/><polygon points="8 4 16 4 16 8 8 8"/>'),
  partRobot: S('<rect x="6" y="18" width="12" height="3" rx="1"/><path d="M10 18v-5l4-5-3-3"/><circle cx="14" cy="8" r="1.8"/><path d="M9 4h4"/>'),
  partOven: S('<rect x="3" y="6" width="18" height="13" rx="2"/><rect x="7" y="9" width="10" height="7" rx="1"/><path d="M10 13c0-1.5 2-2 2-3.5 1 1 2 1.8 2 3.5a2 2 0 1 1-4 0Z"/>'),
  partCabinet: S('<rect x="5" y="3" width="14" height="18" rx="1.5"/><line x1="5" y1="9" x2="19" y2="9"/><line x1="5" y1="15" x2="19" y2="15"/><line x1="10" y1="6" x2="14" y2="6"/><line x1="10" y1="12" x2="14" y2="12"/>'),
  partStairs: S('<path d="M4 20h4v-4h4v-4h4V8h4V4"/><line x1="4" y1="20" x2="20" y2="20"/>'),
  partDoor: S('<rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r="1" fill="currentColor" stroke="none"/><line x1="4" y1="21" x2="20" y2="21"/>'),
  partRollerDoor: S('<rect x="4" y="4" width="16" height="17" rx="1"/><line x1="4" y1="8" x2="20" y2="8"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="16" x2="20" y2="16"/>'),
  partWindow: S('<rect x="4" y="5" width="16" height="14" rx="1"/><line x1="12" y1="5" x2="12" y2="19"/><line x1="4" y1="12" x2="20" y2="12"/>'),
  partColumn: S('<rect x="7" y="3" width="10" height="2.5" rx="0.5"/><rect x="7" y="18.5" width="10" height="2.5" rx="0.5"/><rect x="9" y="5.5" width="6" height="13"/>'),
  partSlab: S('<polygon points="12 4 21 9 12 14 3 9"/><polyline points="3 13 12 18 21 13"/>'),
  partRoom: S('<path d="M3 10 12 3l9 7v11H3V10Z"/><rect x="9" y="14" width="6" height="7"/>'),
  partWall: S('<rect x="3" y="6" width="18" height="12" rx="1"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="9" y1="6" x2="9" y2="12"/><line x1="15" y1="12" x2="15" y2="18"/>'),
  partStool: S('<ellipse cx="12" cy="7" rx="7" ry="2.6"/><path d="M7.5 9.2 5.8 21"/><path d="M16.5 9.2 18.2 21"/><line x1="6.8" y1="15" x2="17.2" y2="15"/><line x1="7.3" y1="11.5" x2="16.7" y2="11.5"/>'),
  partPress: S('<rect x="4" y="19" width="16" height="2.5" rx="0.5"/><path d="M6 19V7h12v12"/><rect x="9.5" y="2.5" width="5" height="4.5" rx="0.5"/><line x1="12" y1="7" x2="12" y2="13"/><rect x="8.5" y="13" width="7" height="2.2"/><rect x="18" y="12" width="3" height="7" rx="0.5"/>'),
  partIonizer: S('<path d="M5 19h14"/><path d="M6.5 19V11M17.5 19V11"/><rect x="7.5" y="6" width="9" height="9" rx="1.5"/><circle cx="12" cy="10.5" r="3"/><circle cx="12" cy="10.5" r="0.8"/>'),
  partLoader: S('<rect x="4" y="4" width="11" height="16" rx="1.5"/><path d="M6.5 8h6M6.5 11.5h6M6.5 15h6"/><path d="M15 12h6m-2.5-2.5L21 12l-2.5 2.5"/>'),
  partScrew: S('<rect x="4" y="4" width="16" height="16" rx="1.5"/><line x1="6" y1="8" x2="18" y2="8"/><line x1="12" y1="8" x2="12" y2="15"/><path d="M10.5 15h3l-1.5 2.5Z"/>'),
  partRouter: S('<rect x="4" y="4" width="16" height="16" rx="1.5"/><rect x="9" y="6.5" width="6" height="5" rx="0.5"/><line x1="12" y1="11.5" x2="12" y2="15.5"/><path d="M7 16.5h10"/>'),
  partDispenser: S('<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M10 6.5h4v4l-2 4-2-4Z"/><circle cx="12" cy="17" r="1.2" fill="currentColor" stroke="none"/>'),
  partAoi: S('<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="10" r="3"/><path d="M8.5 16h7"/><circle cx="12" cy="10" r="0.9" fill="currentColor" stroke="none"/>'),
  partFlux: S('<rect x="5" y="4" width="14" height="16" rx="1.5"/><path d="M8 9h8"/><path d="m9.5 12-1.5 4M12 12v4.5M14.5 12l1.5 4"/>'),
  partSolder: S('<rect x="3" y="13" width="18" height="3" rx="0.8"/><path d="M5 16v4M19 16v4"/><path d="m14.5 13 3-5.5"/><rect x="5" y="8" width="5" height="5" rx="0.8"/><path d="M7.5 8V5h4"/>'),
  partLaser: S('<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M10 6h4v3h-4Z"/><path d="M12 9v8"/><path d="m9.5 16.5 5 0M10.5 14l3 3"/>'),
  partCart: S('<line x1="6" y1="5" x2="6" y2="18"/><line x1="18" y1="7" x2="18" y2="18"/><path d="M6 8.5h12M6 12.5h12M6 16.5h12"/><circle cx="7.5" cy="19.5" r="1.5"/><circle cx="16.5" cy="19.5" r="1.5"/>'),
  partFence: S('<rect x="4" y="4" width="2.2" height="16"/><rect x="17.8" y="4" width="2.2" height="16"/><rect x="6.2" y="6" width="11.6" height="12"/><line x1="10" y1="6" x2="10" y2="18"/><line x1="14" y1="6" x2="14" y2="18"/><line x1="6.2" y1="12" x2="17.8" y2="12"/>'),
  partTrashChute: S('<polygon points="4 3 12 3 10.5 7 5.5 7"/><path d="M6.2 7 L11.5 16.5"/><path d="M9.8 7 L15 16.5"/><rect x="11" y="16.5" width="9" height="4.5" rx="0.8"/>')
};

export function partIconKey(tpl) {
  if (!tpl) return 'cube';
  const aid = String(tpl.assetId || '').toUpperCase();
  if (aid === 'OPR_BATCH_MULTI_01' || tpl.isBatchOp) return 'partBatchOp';
  if (aid === 'CNV_JIG_RETURN_01' || aid === 'CNV_JIG_RETURN_HORIZ_01' || tpl.traits?.is_return_conveyor) return 'partReturnConveyor';
  if (aid.startsWith('CNV_')) return 'partConveyor';
  if (aid.startsWith('JIG_LIFTER') || aid.includes('INVERTER') || tpl.traits?.lifter) return 'partLifter';
  if (aid.startsWith('JIG_')) return 'partBench';
  if (aid.includes('STOOL') || aid.includes('CHAIR')) return 'partStool';
  if (aid.includes('PRESS')) return 'partPress';
  if (aid.includes('IONIZER')) return 'partIonizer';
  if (aid.includes('LOADER') || aid.includes('UNLOADER')) return 'partLoader';
  if (aid.includes('SCREW_ROBOT') || aid.includes('PALLETIZER')) return 'partRobot';
  if (aid.includes('SCREW_XY')) return 'partScrew';
  if (aid.includes('ROUTER')) return 'partRouter';
  if (aid.includes('DISPENSER') || aid.includes('GLUE_SEMI')) return 'partDispenser';
  if (aid.includes('AOI') || aid.includes('ICT') || aid.includes('XRAY') || aid.includes('CHECKWEIGHER')) return 'partAoi';
  if (aid.includes('REFLOW') || aid.includes('CURING') || aid.includes('BURNIN') || aid.includes('WAVE_SOLDER')) return 'partOven';
  if (aid.includes('FLUX')) return 'partFlux';
  if (aid.includes('SOLDER')) return 'partSolder';
  if (aid.includes('LASER')) return 'partLaser';
  if (aid.startsWith('CNT_CARTON_')) return 'partTote';
  if (aid.includes('_CART_')) return 'partCart';
  if (aid.includes('FENCE') || aid.includes('BOLLARD')) return 'partFence';
  if (aid.includes('CABINET')) return 'partCabinet';
  if (aid.startsWith('FAC_HIGHSPEED_DOOR') || aid.startsWith('FAC_DOCK_')) return 'partRollerDoor';
  if (aid.startsWith('FAC_AIR_SHOWER') || aid.startsWith('FAC_ESD_TURNSTILE')) return 'partDoor';
  if (aid.startsWith('FAC_OFFICE_')) return 'partRoom';
  if (aid.startsWith('MCH_TEST') || aid.startsWith('MCH_')) return 'partTestMachine';
  if (aid.startsWith('STN_')) return 'partBench';
  if (aid.startsWith('OPR_')) return 'partOperator';
  if (aid.startsWith('VEH_AMR_')) return 'partAmr';
  if (aid.includes('PALLET_JACK')) return 'partPalletJack';
  if (aid.includes('FLAT_DOLLY')) return 'partCart';
  if (aid.includes('UNDERRIDE') || aid.includes('TUGGER')) return 'partAgv';
  if (aid.startsWith('VEH_')) return 'partForklift';
  if (aid.startsWith('STR_')) return 'partRack';
  if (aid.includes('PALLET_CAGE')) return 'partCagePallet';
  if (aid.startsWith('CNT_PALLET_')) return 'partPallet';
  if (aid.startsWith('CNT_')) return 'partTote';
  if (aid.startsWith('LGC_')) return 'partStopper';
  if (aid.startsWith('FAC_')) return 'partWall';
  if (aid.startsWith('PRD_')) return 'cube';

  const shape = String(tpl.shape || '').toLowerCase();
  const map = {
    conveyor: 'partConveyor',
    parametric_module: 'partConveyor',
    machine: 'partTestMachine',
    robot: 'partRobot',
    oven: 'partOven',
    cabinet: 'partCabinet',
    workstation: 'partBench',
    rack: 'partRack',
    shelf: 'partRack',
    pallet: 'partPallet',
    pallet_empty: 'partPallet',
    tote: 'partTote',
    carton: 'partTote',
    forklift: 'partForklift',
    cart: 'partForklift',
    operator: 'partOperator',
    column: 'partColumn',
    stairs: 'partStairs',
    stairs_l: 'partStairs',
    stairs_u: 'partStairs',
    trash_chute: 'partTrashChute',
    door: 'partDoor',
    roller_door: 'partRollerDoor',
    window: 'partWindow',
    model: 'cube'
  };
  return map[shape] || 'cube';
}

export function iconSvg(name, cls = 'ico') {
  const raw = ICONS[name] || ICONS.cube;
  return cls === 'ico' ? raw : raw.replace('class="ico"', `class="${cls}"`);
}

export function hydrateIcons(root = document) {
  const nodes = root.querySelectorAll('i[data-ico]');
  for (const el of nodes) {
    const name = el.dataset.ico;
    if (!ICONS[name]) continue;
    el.outerHTML = iconSvg(name, el.className || 'ico');
  }
}
