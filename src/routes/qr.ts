import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env } from '../types.js';
import { ok, fail } from '../types.js';
import { encodeQr, qrToSvg, type EcLevel } from '../lib/qr.js';

export const qrRoutes = new Hono<{ Bindings: Env }>();

interface QrParams {
  data: string;
  format: 'svg' | 'json';
  ec: EcLevel;
  margin: number;
}

type ParseResult = { params: QrParams } | { error: string };

function parseParams(input: {
  data?: unknown;
  format?: unknown;
  ec?: unknown;
  margin?: unknown;
}): ParseResult {
  if (typeof input.data !== 'string' || input.data.length === 0) {
    return { error: 'Parameter "data" wajib diisi (string/URL yang mau di-encode).' };
  }

  const format = input.format === undefined ? 'svg' : String(input.format).toLowerCase();
  if (format !== 'svg' && format !== 'json') {
    return { error: 'Parameter "format" harus "svg" atau "json".' };
  }

  const ec = (input.ec === undefined ? 'M' : String(input.ec).toUpperCase()) as EcLevel;
  if (!['L', 'M', 'Q', 'H'].includes(ec)) {
    return { error: 'Parameter "ec" harus salah satu dari "L", "M", "Q", "H".' };
  }

  const margin = input.margin === undefined ? 4 : Number(input.margin);
  if (!Number.isInteger(margin) || margin < 0 || margin > 16) {
    return { error: 'Parameter "margin" harus bilangan bulat 0–16.' };
  }

  return { params: { data: input.data, format, ec, margin } };
}

function respond(c: Context<{ Bindings: Env }>, parsed: ParseResult) {
  if ('error' in parsed) return c.json(fail(parsed.error), 400);
  const { data, format, ec, margin } = parsed.params;

  try {
    if (format === 'svg') {
      const svg = qrToSvg(data, { ecLevel: ec, margin });
      return c.body(svg, 200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        // Konten deterministik dari parameter — aman di-cache lama.
        'Cache-Control': 'public, max-age=86400, immutable',
      });
    }

    const qr = encodeQr(data, ec);
    return c.json(ok({
      data,
      ecLevel: qr.ecLevel,
      version: qr.version,
      size: qr.size,
      margin,
      // Matriks modul tanpa quiet zone; '1' = gelap, '0' = terang.
      modules: qr.modules.map((row) => row.map((cell) => (cell ? '1' : '0')).join('')),
    }), 200, {
      'Cache-Control': 'public, max-age=86400',
    });
  } catch (err) {
    return c.json(fail(err instanceof Error ? err.message : 'Gagal membuat QR code.'), 400);
  }
}

// GET /v1/qr?data=https://nusakit.my.id&format=svg&ec=M&margin=4
qrRoutes.get('/', async (c) => {
  return respond(c, parseParams({
    data: c.req.query('data'),
    format: c.req.query('format'),
    ec: c.req.query('ec'),
    margin: c.req.query('margin'),
  }));
});

// POST /v1/qr — body JSON { data, format?, ec?, margin? } untuk string panjang
qrRoutes.post('/', async (c) => {
  let body: { data?: unknown; format?: unknown; ec?: unknown; margin?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('Invalid JSON body.'), 400);
  }
  return respond(c, parseParams(body));
});
