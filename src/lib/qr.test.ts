import { describe, it, expect } from 'vitest';
import { encodeQr, qrToSvg, qrMaxBytes } from './qr.js';

// Vektor tetap untuk 'https://nusakit.my.id' EC M (versi 2).
// Terverifikasi bit-identik terhadap package referensi `qrcode`
// (mode byte dipaksa) dan hasil decode `jsqr` persis inputnya.
const VECTOR_NUSAKIT_M = [
  '#######..#...##.#.#######',
  '#.....#...#.#..##.#.....#',
  '#.###.#.#..##.###.#.###.#',
  '#.###.#.###..#....#.###.#',
  '#.###.#.##.###..#.#.###.#',
  '#.....#.###.####..#.....#',
  '#######.#.#.#.#.#.#######',
  '........#.##....#........',
  '#.#####....#.##...#####..',
  '..#......##.##...#.#...#.',
  '##..#.#...#.#..#.##.##.##',
  '##.###.#.####.#######...#',
  '....####.#.########.#.###',
  '##...#.#..#.....##.#.#.#.',
  '#....##..####.###.####.##',
  '#...##.##.##...#.#.##...#',
  '#.##..#...##....#####.#..',
  '........#.#.##.##...##...',
  '#######......##.#.#.#.###',
  '#.....#.##..##..#...##.##',
  '#.###.#.###.#.#######.###',
  '#.###.#.##......###.#####',
  '#.###.#.#.###..##....##.#',
  '#.....#..#.#..###.####..#',
  '#######.##.#.....########',
];

describe('encodeQr', () => {
  it('menghasilkan matriks yang sama persis dengan vektor terverifikasi', () => {
    const qr = encodeQr('https://nusakit.my.id', 'M');
    expect(qr.version).toBe(2);
    expect(qr.size).toBe(25);
    expect(qr.modules.map((row) => row.map((c) => (c ? '#' : '.')).join(''))).toEqual(VECTOR_NUSAKIT_M);
  });

  it('ukuran matriks = 17 + 4 * versi', () => {
    for (const data of ['a', 'https://nusakit.my.id', 'x'.repeat(500)]) {
      const qr = encodeQr(data);
      expect(qr.size).toBe(17 + 4 * qr.version);
      expect(qr.modules).toHaveLength(qr.size);
      for (const row of qr.modules) expect(row).toHaveLength(qr.size);
    }
  });

  it('finder pattern ada di tiga sudut', () => {
    const { modules, size } = encodeQr('nusakit');
    const finder = [
      '#######',
      '#.....#',
      '#.###.#',
      '#.###.#',
      '#.###.#',
      '#.....#',
      '#######',
    ];
    const corners: Array<[number, number]> = [[0, 0], [size - 7, 0], [0, size - 7]];
    for (const [ox, oy] of corners) {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          expect(modules[oy + y][ox + x]).toBe(finder[y][x] === '#');
        }
      }
    }
  });

  it('deterministik: input sama menghasilkan matriks sama', () => {
    const a = encodeQr('Halo dunia! éèê — Rp1.500.000 ✓', 'Q');
    const b = encodeQr('Halo dunia! éèê — Rp1.500.000 ✓', 'Q');
    expect(a).toEqual(b);
  });

  it('EC level lebih tinggi memilih versi >= EC level lebih rendah', () => {
    const data = 'https://rangkumanut.my.id/course/msim4204/module/3/summary';
    const versions = (['L', 'M', 'Q', 'H'] as const).map((ec) => encodeQr(data, ec).version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
  });

  it('data tepat di kapasitas maksimum muat di versi 40', () => {
    for (const ec of ['L', 'M', 'Q', 'H'] as const) {
      expect(encodeQr('a'.repeat(qrMaxBytes(ec)), ec).version).toBe(40);
    }
  });

  it('error untuk data kosong', () => {
    expect(() => encodeQr('')).toThrow(/kosong/);
  });

  it('error untuk data melebihi kapasitas', () => {
    expect(() => encodeQr('a'.repeat(qrMaxBytes('H') + 1), 'H')).toThrow(/terlalu panjang/);
    expect(() => encodeQr('a'.repeat(3000), 'L')).toThrow(/terlalu panjang/);
  });
});

describe('qrMaxBytes', () => {
  it('sesuai tabel kapasitas QR versi 40 mode byte', () => {
    expect(qrMaxBytes('L')).toBe(2953);
    expect(qrMaxBytes('M')).toBe(2275);
    expect(qrMaxBytes('Q')).toBe(1663);
    expect(qrMaxBytes('H')).toBe(1273);
  });
});

describe('qrToSvg', () => {
  it('menghasilkan SVG dengan viewBox dan path yang benar', () => {
    const svg = qrToSvg('https://nusakit.my.id');
    // Versi 2 → size 25, margin default 4 → dimensi 33.
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 33 33"');
    expect(svg).toContain('<rect width="33" height="33" fill="#ffffff"/>');
    expect(svg).toMatch(/<path d="M[0-9 ]+h\d+v1h-\d+z/);
    expect(svg.endsWith('</svg>')).toBe(true);
  });

  it('menghormati margin dan warna kustom', () => {
    const svg = qrToSvg('nusakit', { margin: 0, dark: '#123456', light: '#abcdef' });
    const { size } = encodeQr('nusakit');
    expect(svg).toContain(`viewBox="0 0 ${size} ${size}"`);
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('fill="#abcdef"');
  });

  it('error untuk margin negatif / bukan bilangan bulat', () => {
    expect(() => qrToSvg('nusakit', { margin: -1 })).toThrow(/Margin/);
    expect(() => qrToSvg('nusakit', { margin: 1.5 })).toThrow(/Margin/);
  });
});
