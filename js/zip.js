// 最小的 zip 產生器：不壓縮（store）、檔名為 UTF-8、不支援 zip64。
const UTF8 = 0x0800;
const CHUNK = 1024 * 1024;
const MAX_BYTES = 0xffffffff;
const MAX_FILES = 0xffff;
const encoder = new TextEncoder();

const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

/** 分段讀取，不把整個檔案同時放進記憶體。 */
async function crc32(blob, signal, onBytes) {
  let crc = 0xffffffff;
  for (let at = 0; at < blob.size; at += CHUNK) {
    const chunk = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    signal.throwIfAborted();
    for (let i = 0; i < chunk.length; i += 1) crc = TABLE[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
    onBytes(chunk.length);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 欄位依序以小端序寫入；每個欄位是 [位元組數, 值]。 */
function record(fields, name) {
  const bytes = new Uint8Array(fields.reduce((sum, [length]) => sum + length, 0) + name.length);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [length, value] of fields) {
    if (length === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += length;
  }
  bytes.set(name, at);
  return bytes;
}

/** [時間, 日期]。DOS 只能表示 1980 到 2107 年，偶數秒。 */
function dosTime(value) {
  let date = new Date(value);
  if (Number.isNaN(date.getTime())) date = new Date();
  if (date.getFullYear() < 1980) date = new Date(1980, 0, 1);
  if (date.getFullYear() > 2107) date = new Date(2107, 11, 31, 23, 59, 58);
  return [
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  ];
}

/** 這些檔案（{ path, size }）是否放得進沒有 zip64 的 zip。 */
export function fitsZip(files) {
  const total = files.reduce((sum, { path, size }) => sum + size + 76 + 2 * encoder.encode(path).length, 22);
  return files.length <= MAX_FILES && total < MAX_BYTES;
}

/** files 是 { path, blob, modified }。回傳的 Blob 直接引用各檔案的 Blob。 */
export async function createZip(files, { signal, onBytes }) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { path, blob, modified } of files) {
    const name = encoder.encode(path);
    const crc = await crc32(blob, signal, onBytes);
    const [time, date] = dosTime(modified);
    // 解壓需要的版本、旗標、方法（0 = 不壓縮）、時間、CRC、壓縮後與原始大小、檔名與附加欄長度。
    const common = [[2, 20], [2, UTF8], [2, 0], [2, time], [2, date], [4, crc], [4, blob.size], [4, blob.size],
      [2, name.length], [2, 0]];
    const local = record([[4, 0x04034b50], ...common], name);
    // 中央目錄多了：製作版本、註解長度、磁碟編號、內外部屬性、本地標頭位置。
    directory.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
    parts.push(local, blob);
    offset += local.length + blob.size;
  }
  const length = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, length], [4, offset],
    [2, 0]], new Uint8Array());
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
