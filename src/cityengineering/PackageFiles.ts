/** JSON package envelopes keep binary images as base64; ZIP entries contain their original bytes. */
export const isBinaryPackageFile = (name: string): boolean => /\.(png|jpe?g|webp)$/i.test(name);
export function packageFileBytes(name: string, content: string): Uint8Array {
  if (!isBinaryPackageFile(name)) return new TextEncoder().encode(content);
  if (!content || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(content)) throw new Error(`图片文件编码无效：${name}`);
  const value = atob(content);
  return Uint8Array.from(value, c => c.charCodeAt(0));
}
export function packageFileString(name: string, data: Uint8Array): string {
  if (!isBinaryPackageFile(name)) return new TextDecoder('utf-8', { fatal: true }).decode(data);
  let value = '';
  for (let i = 0; i < data.length; i += 32768) value += String.fromCharCode(...data.subarray(i, i + 32768));
  return btoa(value);
}
