/**
 * QR Code generator — encode string/URL menjadi QR code.
 *
 * Implementasi dari nol (zero-dependency) mengikuti spesifikasi QR Code
 * (ISO/IEC 18004): mode byte (UTF-8), error correction level L/M/Q/H,
 * versi 1–40 dipilih otomatis yang terkecil yang muat.
 */

export type EcLevel = 'L' | 'M' | 'Q' | 'H';

export interface QrCode {
  /** Versi QR terpilih (1–40). */
  version: number;
  /** Ukuran matriks dalam modul (17 + 4 * version). */
  size: number;
  /** Level error correction yang dipakai. */
  ecLevel: EcLevel;
  /** modules[y][x] === true berarti modul gelap. Tanpa quiet zone. */
  modules: boolean[][];
}

export interface QrSvgOptions {
  ecLevel?: EcLevel;
  /** Quiet zone dalam modul (default 4). */
  margin?: number;
  /** Warna modul gelap (default '#000000'). */
  dark?: string;
  /** Warna latar (default '#ffffff'). */
  light?: string;
}

const MIN_VERSION = 1;
const MAX_VERSION = 40;

// Bit format info per EC level (2 bit pertama format information).
const EC_FORMAT_BITS: Record<EcLevel, number> = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

// Tabel spesifikasi QR: [EC level][versi] (indeks 0 tidak dipakai).
const ECC_CODEWORDS_PER_BLOCK: Record<EcLevel, number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};

const NUM_EC_BLOCKS: Record<EcLevel, number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 38, 40, 43, 45, 47, 49, 51],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 38, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

/** Jumlah modul data mentah (di luar function pattern) untuk suatu versi. */
function numRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36; // version information
  }
  return result;
}

/** Kapasitas codeword data (di luar ECC) untuk versi + EC level. */
function numDataCodewords(version: number, ecLevel: EcLevel): number {
  return (
    Math.floor(numRawDataModules(version) / 8) -
    ECC_CODEWORDS_PER_BLOCK[ecLevel][version] * NUM_EC_BLOCKS[ecLevel][version]
  );
}

/** Panjang character count indicator mode byte: 8 bit (V1–9), 16 bit (V10–40). */
function charCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/**
 * Kapasitas maksimum data dalam byte (UTF-8) untuk EC level tertentu
 * pada versi maksimum (40).
 */
export function qrMaxBytes(ecLevel: EcLevel = 'M'): number {
  const capacityBits = numDataCodewords(MAX_VERSION, ecLevel) * 8;
  return Math.floor((capacityBits - 4 - charCountBits(MAX_VERSION)) / 8);
}

// ─── Galois field GF(256), polinomial primitif 0x11D ─────────────────────────

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if (((y >>> i) & 1) !== 0) z ^= x;
  }
  return z;
}

/** Koefisien polinomial generator Reed–Solomon untuk `degree` codeword ECC. */
function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < result.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

// ─── Bitstream ────────────────────────────────────────────────────────────────

class BitBuffer {
  private bits: number[] = [];

  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  }

  get length(): number {
    return this.bits.length;
  }

  /** Kemas bit menjadi byte (harus kelipatan 8). */
  toBytes(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | this.bits[i + j];
      out.push(byte);
    }
    return out;
  }
}

/** Bangun codeword data (termasuk terminator & padding) untuk versi terpilih. */
function buildDataCodewords(bytes: Uint8Array, version: number, ecLevel: EcLevel): number[] {
  const capacityBits = numDataCodewords(version, ecLevel) * 8;
  const bb = new BitBuffer();
  bb.append(0b0100, 4); // mode indicator: byte
  bb.append(bytes.length, charCountBits(version));
  for (const b of bytes) bb.append(b, 8);

  // Terminator + pad ke batas byte
  bb.append(0, Math.min(4, capacityBits - bb.length));
  bb.append(0, (8 - (bb.length % 8)) % 8);
  // Pad byte bergantian 0xEC, 0x11
  for (let pad = 0xec; bb.length < capacityBits; pad ^= 0xec ^ 0x11) {
    bb.append(pad, 8);
  }
  return bb.toBytes();
}

/** Bagi codeword data ke blok, hitung ECC per blok, lalu interleave. */
function addEccAndInterleave(data: number[], version: number, ecLevel: EcLevel): number[] {
  const numBlocks = NUM_EC_BLOCKS[ecLevel][version];
  const eccLen = ECC_CODEWORDS_PER_BLOCK[ecLevel][version];
  const totalCodewords = Math.floor(numRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortBlockLen = Math.floor(totalCodewords / numBlocks);

  const divisor = reedSolomonDivisor(eccLen);
  const blocks: number[][] = [];
  let k = 0;
  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - eccLen + (i >= numShortBlocks ? 1 : 0);
    const block = data.slice(k, k + datLen);
    k += datLen;
    const ecc = reedSolomonRemainder(block, divisor);
    // Blok pendek diberi satu byte dummy agar interleave rata; dibuang saat output.
    if (i < numShortBlocks) block.push(0);
    blocks.push([...block, ...ecc]);
  }

  const result: number[] = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      // Lewati byte dummy di blok pendek (posisi tepat sebelum ECC).
      if (i !== shortBlockLen - eccLen || j >= numShortBlocks) {
        result.push(blocks[j][i]);
      }
    }
  }
  return result;
}

// ─── Matriks modul ────────────────────────────────────────────────────────────

class QrMatrix {
  readonly size: number;
  readonly modules: boolean[][];
  private readonly isFunction: boolean[][];

  constructor(readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.isFunction = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }

  private setFunction(x: number, y: number, dark: boolean): void {
    if (0 <= x && x < this.size && 0 <= y && y < this.size) {
      this.modules[y][x] = dark;
      this.isFunction[y][x] = true;
    }
  }

  drawFunctionPatterns(): void {
    // Timing patterns
    for (let i = 0; i < this.size; i++) {
      this.setFunction(6, i, i % 2 === 0);
      this.setFunction(i, 6, i % 2 === 0);
    }
    // Finder patterns (3 sudut)
    this.drawFinder(3, 3);
    this.drawFinder(this.size - 4, 3);
    this.drawFinder(3, this.size - 4);
    // Alignment patterns
    const align = alignmentPositions(this.version);
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        // Lewati tiga sudut yang tumpang tindih finder pattern.
        if (!((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0))) {
          this.drawAlignment(align[j], align[i]);
        }
      }
    }
    // Format bits dummy (di-reserve dulu, nilai asli digambar setelah masking)
    this.drawFormatBits(0);
    // Version information
    if (this.version >= 7) this.drawVersion();
  }

  private drawFinder(cx: number, cy: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        this.setFunction(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }

  private drawAlignment(cx: number, cy: number): void {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        this.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  drawFormatBits(mask: number, ecLevel: EcLevel = 'M'): void {
    const data = (EC_FORMAT_BITS[ecLevel] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    // Salinan pertama: di sekitar finder kiri-atas
    for (let i = 0; i <= 5; i++) this.setFunction(8, i, getBit(bits, i));
    this.setFunction(8, 7, getBit(bits, 6));
    this.setFunction(8, 8, getBit(bits, 7));
    this.setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) this.setFunction(14 - i, 8, getBit(bits, i));
    // Salinan kedua: terpisah di kanan-atas dan kiri-bawah
    for (let i = 0; i < 8; i++) this.setFunction(this.size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) this.setFunction(8, this.size - 15 + i, getBit(bits, i));
    this.setFunction(8, this.size - 8, true); // dark module
  }

  private drawVersion(): void {
    let rem = this.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = getBit(bits, i);
      this.setFunction(this.size - 11 + (i % 3), Math.floor(i / 3), bit);
      this.setFunction(Math.floor(i / 3), this.size - 11 + (i % 3), bit);
    }
  }

  /** Tempatkan codeword (data + ECC terinterleave) secara zigzag dari kanan-bawah. */
  drawCodewords(data: number[]): void {
    let i = 0; // indeks bit
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // lewati kolom timing vertikal
      for (let vert = 0; vert < this.size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? this.size - 1 - vert : vert;
          if (!this.isFunction[y][x] && i < data.length * 8) {
            this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  }

  applyMask(mask: number): void {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (this.isFunction[y][x]) continue;
        let invert: boolean;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          default: throw new Error(`Mask tidak valid: ${mask}`);
        }
        if (invert) this.modules[y][x] = !this.modules[y][x];
      }
    }
  }

  clone(): QrMatrix {
    const copy = new QrMatrix(this.version);
    for (let y = 0; y < this.size; y++) {
      copy.modules[y] = [...this.modules[y]];
      (copy as unknown as { isFunction: boolean[][] }).isFunction[y] = [...this.isFunction[y]];
    }
    return copy;
  }

  /** Skor penalti mask menurut aturan evaluasi spesifikasi QR. */
  penaltyScore(): number {
    const m = this.modules;
    const size = this.size;
    let result = 0;

    // Aturan 1: run modul sewarna sepanjang >= 5 (baris & kolom)
    for (let y = 0; y < size; y++) {
      let runColor = m[y][0];
      let runLen = 1;
      for (let x = 1; x < size; x++) {
        if (m[y][x] === runColor) runLen++;
        else {
          if (runLen >= 5) result += 3 + (runLen - 5);
          runColor = m[y][x];
          runLen = 1;
        }
      }
      if (runLen >= 5) result += 3 + (runLen - 5);
    }
    for (let x = 0; x < size; x++) {
      let runColor = m[0][x];
      let runLen = 1;
      for (let y = 1; y < size; y++) {
        if (m[y][x] === runColor) runLen++;
        else {
          if (runLen >= 5) result += 3 + (runLen - 5);
          runColor = m[y][x];
          runLen = 1;
        }
      }
      if (runLen >= 5) result += 3 + (runLen - 5);
    }

    // Aturan 2: blok 2x2 sewarna
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) result += 3;
      }
    }

    // Aturan 3: pola finder-like 1011101 dengan 4 modul terang di salah satu sisi
    const isPattern = (cells: boolean[]): boolean => {
      // 10111010000 atau 00001011101
      const a = [true, false, true, true, true, false, true, false, false, false, false];
      const b = [false, false, false, false, true, false, true, true, true, false, true];
      return cells.every((v, i) => v === a[i]) || cells.every((v, i) => v === b[i]);
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x + 11 <= size; x++) {
        if (isPattern(m[y].slice(x, x + 11))) result += 40;
      }
    }
    for (let x = 0; x < size; x++) {
      for (let y = 0; y + 11 <= size; y++) {
        const col: boolean[] = [];
        for (let i = 0; i < 11; i++) col.push(m[y + i][x]);
        if (isPattern(col)) result += 40;
      }
    }

    // Aturan 4: proporsi modul gelap menyimpang dari 50%
    let dark = 0;
    for (const row of m) for (const cell of row) if (cell) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * 10;

    return result;
  }
}

function getBit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const num = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (num * 2 - 2)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < num; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

// ─── API publik ───────────────────────────────────────────────────────────────

/**
 * Encode string menjadi QR code (mode byte, UTF-8).
 * Memilih versi terkecil yang muat; melempar Error jika data kosong
 * atau melebihi kapasitas versi 40 untuk EC level tersebut.
 */
export function encodeQr(data: string, ecLevel: EcLevel = 'M'): QrCode {
  if (!data) throw new Error('Data QR tidak boleh kosong.');
  const bytes = new TextEncoder().encode(data);

  let version = 0;
  for (let v = MIN_VERSION; v <= MAX_VERSION; v++) {
    const capacityBits = numDataCodewords(v, ecLevel) * 8;
    if (4 + charCountBits(v) + bytes.length * 8 <= capacityBits) {
      version = v;
      break;
    }
  }
  if (version === 0) {
    throw new Error(
      `Data terlalu panjang: ${bytes.length} byte melebihi kapasitas maksimum ${qrMaxBytes(ecLevel)} byte untuk EC level ${ecLevel}.`,
    );
  }

  const dataCodewords = buildDataCodewords(bytes, version, ecLevel);
  const allCodewords = addEccAndInterleave(dataCodewords, version, ecLevel);

  const base = new QrMatrix(version);
  base.drawFunctionPatterns();
  base.drawCodewords(allCodewords);

  // Coba semua mask, pilih skor penalti terendah.
  let best: QrMatrix | null = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.clone();
    candidate.applyMask(mask);
    candidate.drawFormatBits(mask, ecLevel);
    const penalty = candidate.penaltyScore();
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = candidate;
    }
  }

  return { version, size: best!.size, ecLevel, modules: best!.modules };
}

/** Encode string menjadi QR code dalam bentuk SVG. */
export function qrToSvg(data: string, options: QrSvgOptions = {}): string {
  const { ecLevel = 'M', margin = 4, dark = '#000000', light = '#ffffff' } = options;
  if (!Number.isInteger(margin) || margin < 0) {
    throw new Error('Margin harus bilangan bulat >= 0.');
  }
  const qr = encodeQr(data, ecLevel);
  const dim = qr.size + margin * 2;

  // Gabungkan run horizontal modul gelap menjadi satu path agar SVG ringkas.
  let path = '';
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (!qr.modules[y][x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < qr.size && qr.modules[y][x + run]) run++;
      path += `M${x + margin} ${y + margin}h${run}v1h-${run}z`;
      x += run;
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="QR code">` +
    `<rect width="${dim}" height="${dim}" fill="${light}"/>` +
    `<path d="${path}" fill="${dark}"/></svg>`
  );
}
