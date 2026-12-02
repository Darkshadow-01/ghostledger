/**
 * Minimal QR Code encoder (Phase 4) — byte mode, ECC level M, versions 1-10.
 *
 * This exists so the TOTP setup screen can render a scannable QR without a
 * network call or a third-party runtime. It is deliberately narrow: the only
 * input is a short otpauth:// URI, which fits version 10-M. A full encoder is
 * not needed and would be more code to get wrong.
 *
 * Validated against `segno` reference matrices in qr.test.ts.
 */

// --- GF(256) -----------------------------------------------------------------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
}

function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= mul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function reedSolomon(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j += 1) res[i + j] ^= mul(gen[j], factor);
  }
  return res.slice(data.length);
}

// --- version tables (ECC level M, versions 1-10) -----------------------------
interface BlockSpec {
  ecPerBlock: number;
  /** [count, dataCodewordsPerBlock] per group. */
  groups: Array<[number, number]>;
}

const M_TABLE: Record<number, BlockSpec> = {
  1: { ecPerBlock: 10, groups: [[1, 16]] },
  2: { ecPerBlock: 16, groups: [[1, 28]] },
  3: { ecPerBlock: 26, groups: [[1, 44]] },
  4: { ecPerBlock: 18, groups: [[2, 32]] },
  5: { ecPerBlock: 24, groups: [[2, 43]] },
  6: { ecPerBlock: 16, groups: [[4, 27]] },
  7: { ecPerBlock: 18, groups: [[4, 31]] },
  8: { ecPerBlock: 22, groups: [[2, 38], [2, 39]] },
  9: { ecPerBlock: 22, groups: [[3, 36], [2, 37]] },
  10: { ecPerBlock: 26, groups: [[4, 43], [1, 44]] },
};

const ALIGNMENT: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

function dataCapacity(version: number): number {
  return M_TABLE[version].groups.reduce((sum, [count, words]) => sum + count * words, 0);
}

// --- bit buffer --------------------------------------------------------------
class BitBuffer {
  bits: number[] = [];
  push(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push((value >>> i) & 1);
  }
  get length(): number {
    return this.bits.length;
  }
}

function encodeData(bytes: Uint8Array, version: number): Uint8Array {
  const capacityBits = dataCapacity(version) * 8;
  const buffer = new BitBuffer();
  buffer.push(0b0100, 4); // byte mode
  buffer.push(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) buffer.push(byte, 8);
  buffer.push(0, Math.min(4, capacityBits - buffer.length)); // terminator
  while (buffer.length % 8 !== 0) buffer.push(0, 1);
  const data = new Uint8Array(capacityBits / 8);
  for (let i = 0; i < buffer.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | (buffer.bits[i + j] ?? 0);
    data[i / 8] = byte;
  }
  for (let i = buffer.length / 8, pad = 0; i < data.length; i += 1, pad += 1) {
    data[i] = pad % 2 === 0 ? 0xec : 0x11;
  }
  return data;
}

interface Codewords {
  data: Uint8Array;
  ec: Uint8Array;
  blocks: number;
}

function interleave(data: Uint8Array, version: number): Codewords {
  const spec = M_TABLE[version];
  const blocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, words] of spec.groups) {
    for (let b = 0; b < count; b += 1) {
      blocks.push(data.slice(offset, offset + words));
      offset += words;
    }
  }
  const ecBlocks = blocks.map((block) => reedSolomon(block, spec.ecPerBlock));
  const maxData = Math.max(...blocks.map((b) => b.length));
  const outData: number[] = [];
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) if (i < block.length) outData.push(block[i]);
  }
  const outEc: number[] = [];
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) outEc.push(block[i]);
  }
  return { data: Uint8Array.from(outData), ec: Uint8Array.from(outEc), blocks: blocks.length };
}

// --- matrix ------------------------------------------------------------------
function bchFormat(mask: number): number {
  const data = (0b00 << 3) | mask; // ECC level M = 00
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersion(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function buildMatrix(version: number, mask: number, codewords: Codewords): boolean[][] {
  const size = version * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const set = (row: number, col: number, dark: boolean, reserve = true): void => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    modules[row][col] = dark;
    if (reserve) reserved[row][col] = true;
  };

  // Finder patterns + separators.
  for (const [top, left] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ]) {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const inFinder =
          (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        set(top + r, left + c, inFinder);
      }
    }
  }

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Alignment patterns.
  const centers = ALIGNMENT[version];
  for (const row of centers) {
    for (const col of centers) {
      if (reserved[row][col]) continue;
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          set(row + r, col + c, dark);
        }
      }
    }
  }

  // Reserve format areas.
  for (let i = 0; i <= 8; i += 1) {
    if (!reserved[8][i]) set(8, i, false);
    if (!reserved[i][8]) set(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) set(8, size - 1 - i, false);
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, false);

  // Version information (v7+).
  if (version >= 7) {
    const bits = bchVersion(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >> i) & 1) === 1;
      set(Math.floor(i / 3), size - 11 + (i % 3), dark);
      set(size - 11 + (i % 3), Math.floor(i / 3), dark);
    }
  }

  // Data placement (zigzag from bottom-right, skipping the timing column).
  const all = new Uint8Array(codewords.data.length + codewords.ec.length);
  all.set(codewords.data);
  all.set(codewords.ec, codewords.data.length);
  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i += 1) {
      const row = upward ? size - 1 - i : i;
      for (let j = 0; j < 2; j += 1) {
        const col = right - j;
        if (reserved[row][col]) continue;
        const byte = all[bitIndex >> 3] ?? 0;
        const bit = ((byte >> (7 - (bitIndex & 7))) & 1) === 1;
        modules[row][col] = bit;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }

  // Apply the mask to data modules only.
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (!reserved[row][col] && maskBit(mask, row, col)) modules[row][col] = !modules[row][col];
    }
  }

  // Format information.
  const format = bchFormat(mask);
  const bit = (i: number): boolean => ((format >> i) & 1) === 1;
  // Copy 1: column 8 rows 0-8, then row 8 columns 7-0.
  for (let i = 0; i <= 5; i += 1) modules[i][8] = bit(i);
  modules[7][8] = bit(6);
  modules[8][8] = bit(7);
  modules[8][7] = bit(8);
  for (let i = 9; i < 15; i += 1) modules[8][14 - i] = bit(i);
  // Copy 2: row 8 columns size-1..size-8, then column 8 rows size-7..size-1.
  for (let i = 0; i < 8; i += 1) modules[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i][8] = bit(i);
  modules[size - 8][8] = true;

  return modules;
}

// --- mask selection ----------------------------------------------------------
function penalty(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;

  const runs = (get: (i: number, j: number) => boolean): void => {
    for (let i = 0; i < size; i += 1) {
      let run = 1;
      for (let j = 1; j < size; j += 1) {
        if (get(i, j) === get(i, j - 1)) {
          run += 1;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
  };
  runs((i, j) => modules[i][j]);
  runs((i, j) => modules[j][i]);

  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const v = modules[row][col];
      if (
        v === modules[row][col + 1] &&
        v === modules[row + 1][col] &&
        v === modules[row + 1][col + 1]
      ) {
        score += 3;
      }
    }
  }

  const finder = [true, false, true, true, true, false, true];
  const matches = (values: boolean[]): boolean => finder.every((v, i) => v === values[i]);
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j <= size - 11; j += 1) {
      const rowSeq = Array.from({ length: 11 }, (_, k) => modules[i][j + k]);
      const colSeq = Array.from({ length: 11 }, (_, k) => modules[j + k][i]);
      if (
        matches([...rowSeq.slice(0, 7), false, false, false, false]) ||
        matches([false, false, false, false, ...rowSeq.slice(4)])
      ) {
        score += 40;
      }
      if (
        matches([...colSeq.slice(0, 7), false, false, false, false]) ||
        matches([false, false, false, false, ...colSeq.slice(4)])
      ) {
        score += 40;
      }
    }
  }

  let dark = 0;
  for (const row of modules) for (const v of row) if (v) dark += 1;
  const total = size * size;
  score += Math.floor(Math.abs((dark * 20) / total - 10)) * 10;
  return score;
}

export interface QrMatrix {
  version: number;
  mask: number;
  size: number;
  modules: boolean[][];
}

/** Encodes `text` as a QR matrix. Throws when it does not fit version 10-M. */
export function encodeQr(text: string, opts: { mask?: number; version?: number } = {}): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  let version = opts.version ?? 1;
  if (!M_TABLE[version]) throw new Error('qr: unsupported version');
  if (opts.version === undefined) {
    while (version <= 10) {
      const headerBits = 4 + (version <= 9 ? 8 : 16);
      if (headerBits + bytes.length * 8 <= dataCapacity(version) * 8) break;
      version += 1;
    }
    if (version > 10) throw new Error('qr: data does not fit version 10-M');
  } else {
    const headerBits = 4 + (version <= 9 ? 8 : 16);
    if (headerBits + bytes.length * 8 > dataCapacity(version) * 8) {
      throw new Error('qr: data does not fit the requested version');
    }
  }

  const data = encodeData(bytes, version);
  const codewords = interleave(data, version);

  if (opts.mask !== undefined) {
    return {
      version,
      mask: opts.mask,
      size: version * 4 + 17,
      modules: buildMatrix(version, opts.mask, codewords),
    };
  }

  let best: QrMatrix | null = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const modules = buildMatrix(version, mask, codewords);
    const score = penalty(modules);
    if (score < bestScore) {
      bestScore = score;
      best = { version, mask, size: version * 4 + 17, modules };
    }
  }
  return best as QrMatrix;
}

/**
 * Path data for the dark modules, offset by a 4-module quiet zone. The caller
 * renders `<rect>` + `<path>` itself, so no HTML string is ever injected.
 */
export function qrPathData(qr: QrMatrix): { dim: number; d: string } {
  const quiet = 4;
  const dim = qr.size + quiet * 2;
  let d = '';
  for (let row = 0; row < qr.size; row += 1) {
    for (let col = 0; col < qr.size; col += 1) {
      if (qr.modules[row][col]) d += `M${col + quiet},${row + quiet}h1v1h-1z`;
    }
  }
  return { dim, d };
}
