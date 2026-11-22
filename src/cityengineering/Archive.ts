import { packageFileBytes, packageFileString } from './PackageFiles';
import type { EngineeringPackage } from './types';

// Minimal uncompressed ZIP writer. No external dependency.
export function makeZip(files: Record<string, string>, compressed?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const entries = Object.entries(files).map(([name,content])=>{const original=packageFileBytes(name,content),deflated=compressed?.get(name);const data=deflated&&deflated.length<original.length?deflated:original;return{name:encoder.encode(name),data,size:original.length,method:data===original?0:8,crc:crc32(original)};});
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const local = new Uint8Array(30 + entry.name.length + entry.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x0800, true);
    view.setUint16(8, entry.method, true); view.setUint16(10, 0, true); view.setUint16(12, 0, true);
    view.setUint32(14, entry.crc, true); view.setUint32(18, entry.data.length, true); view.setUint32(22, entry.size, true);
    view.setUint16(26, entry.name.length, true); view.setUint16(28, 0, true);
    local.set(entry.name, 30); local.set(entry.data, 30 + entry.name.length);
    localParts.push(local);
    const central = new Uint8Array(46 + entry.name.length);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, 0x02014b50, true); cview.setUint16(4, 20, true); cview.setUint16(6, 20, true); cview.setUint16(8, 0x0800, true);
    cview.setUint16(10, entry.method, true); cview.setUint16(12, 0, true); cview.setUint16(14, 0, true);
    cview.setUint32(16, entry.crc, true); cview.setUint32(20, entry.data.length, true); cview.setUint32(24, entry.size, true);
    cview.setUint16(28, entry.name.length, true); cview.setUint16(30, 0, true); cview.setUint16(32, 0, true);
    cview.setUint16(34, 0, true); cview.setUint16(36, 0, true); cview.setUint32(38, 0, true); cview.setUint32(42, offset, true);
    central.set(entry.name, 46); centralParts.push(central);
    offset += local.length;
  }
  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const eview = new DataView(end.buffer);
  eview.setUint32(0, 0x06054b50, true); eview.setUint16(4, 0, true); eview.setUint16(6, 0, true);
  eview.setUint16(8, entries.length, true); eview.setUint16(10, entries.length, true);
  eview.setUint32(12, centralSize, true); eview.setUint32(16, centralOffset, true); eview.setUint16(20, 0, true);
  const total = localParts.reduce((sum, part) => sum + part.length, 0) + centralSize + end.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts]) { output.set(part, cursor); cursor += part.length; }
  output.set(end, cursor);
  return output;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Central-directory reader supports ordinary ZIPs, including data descriptors. */
export async function readZip(bytes: Uint8Array): Promise<EngineeringPackage> {
  if (bytes.byteLength > 256 * 1024 * 1024) throw new Error('工程包超过 256 MB。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), decoder = new TextDecoder('utf-8', { fatal: true });
  let tail = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { tail = i; break; }
  if (tail < 0) throw new Error('不是完整 ZIP 工程包。');
  const count = view.getUint16(tail + 10, true), offset = view.getUint32(tail + 16, true);
  if (count > 128 || view.getUint16(tail + 4, true) || view.getUint16(tail + 6, true)) throw new Error('不支持多卷或超多文件 ZIP。');
  const files: Record<string, string> = {}; let cursor = offset, total = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('ZIP 文件目录损坏。');
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), crc = view.getUint32(cursor + 16, true), compressed = view.getUint32(cursor + 20, true), size = view.getUint32(cursor + 24, true);
    const n = view.getUint16(cursor + 28, true), extra = view.getUint16(cursor + 30, true), comment = view.getUint16(cursor + 32, true), local = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + n)); cursor += 46 + n + extra + comment;
    if (!name || /[/\\]|^\./.test(name) || name in files || flags & 1 || ![0, 8].includes(method) || size > 128 * 1024 * 1024 || (total += size) > 256 * 1024 * 1024) throw new Error('ZIP 文件名、压缩方式或大小不受支持。请把文件直接放在包根目录。');
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error('ZIP 文件头损坏。');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressed > bytes.length) throw new Error('ZIP 文件已截断。');
    let data = bytes.slice(start, start + compressed);
    if (method === 8) {
      const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
      const reader = stream.getReader(), parts: Uint8Array[] = []; let length = 0;
      for (;;) { const value = await reader.read(); if (value.done) break; length += value.value.length; if (length > size) { await reader.cancel(); throw new Error('ZIP 解压大小超过声明。'); } parts.push(value.value); }
      data = new Uint8Array(length); let at = 0; for (const part of parts) { data.set(part, at); at += part.length; }
    }
    if (data.length !== size || crc32(data) !== crc) throw new Error(`ZIP 校验失败：${name}`);
    files[name] = packageFileString(name,data);
  }
  return { files };
}

export async function readEngineeringFiles(files: readonly File[]): Promise<EngineeringPackage> {
  if (!files.length) throw new Error('未选择工程包。');
  if (files.length === 1 && files[0]!.name.toLowerCase().endsWith('.zip')) return readZip(new Uint8Array(await files[0]!.arrayBuffer()));
  if (files.length === 1) {
    const parsed = JSON.parse(await files[0]!.text()) as EngineeringPackage;
    if (parsed.files && Object.values(parsed.files).every(value => typeof value === 'string')) return parsed;
    throw new Error('单个 JSON 必须是包含 files 的完整包；也可同时选择 result/changes/validation/manifest JSON、SVG 和结果快照，或选择 ZIP。');
  }
  const values: Record<string, string> = {};
  for (const file of files) { if (file.name in values) throw new Error('存在同名文件。'); values[file.name] = packageFileString(file.name,new Uint8Array(await file.arrayBuffer())); }
  return { files: values };
}

export function downloadEngineeringPackage(pkg: EngineeringPackage, name: string): void {
  const zip = makeZip(pkg.files), url = URL.createObjectURL(new Blob([zip.slice().buffer as ArrayBuffer], { type: 'application/zip' }));
  const link = document.createElement('a'); link.href = url; link.download = `${name.replace(/[^\p{L}\p{N}_.-]/gu, '_')}.zip`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
