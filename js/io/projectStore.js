// ==========================================================================
// Lưu / Mở Dự Án (.factory.json), Xuất AutoCAD (.DXF), Xuất 3D (.GLB/.OBJ)
// ==========================================================================

import { generateFactoryDXF } from './dxfExporter.js';

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugifyName(name) {
  return String(name || 'nha-may')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'factory_layout';
}

export function exportProjectJson(store) {
  const json = JSON.stringify(store.factory, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `${slugifyName(store.factory.meta.name)}.factory.json`);
}

export function exportAutoCadDxf(store, scope = 'visible') {
  const dxfContent = generateFactoryDXF(store, scope);
  const blob = new Blob([dxfContent], { type: 'application/dxf;charset=utf-8' });
  const suffix = scope === 'visible' && store.isolateTarget ? '_isolated' : '_full';
  downloadBlob(blob, `${slugifyName(store.factory.meta.name)}${suffix}.dxf`);
}

export async function exportModel3D(store, scene3d) {
  const { blob, ext } = await scene3d.export3DBlob();
  downloadBlob(blob, `${slugifyName(store.factory.meta.name)}_3d.${ext}`);
  return ext;
}

export function exportScreenshotPng(store, scene3d) {
  const dataUrl = scene3d.captureScreenshotDataUrl();
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${slugifyName(store.factory.meta.name)}_3d_view.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
