import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as replicad from 'replicad';

function positive(value, label) {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} sıfırdan büyük olmalı.`);
  return value;
}

function drawSvgContours(source, scale) {
  const tokens = source.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  if (source.replace(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g, '').replace(/[\s,]/g, '')) {
    throw new Error('SVG yolunda geçersiz karakter var.');
  }
  const counts = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6 };
  const result = [];
  const point = ([x, y]) => [x * scale, -y * scale];
  let position = [0, 0], start, pen, command;
  for (let index = 0; index < tokens.length;) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    const mode = command?.toUpperCase();
    if (mode === 'Z') {
      if (!pen) throw new Error('SVG kapatma komutundan önce açık kontur olmalı.');
      result.push(pen.close());
      position = start;
      pen = null;
      command = null;
      continue;
    }
    const count = counts[mode];
    if (!count) throw new Error(`SVG yol komutu desteklenmiyor: ${command ?? tokens[index]}.`);
    const values = tokens.slice(index, index + count).map(Number);
    if (values.length !== count || !values.every(Number.isFinite)) throw new Error(`SVG ${command} komutunun koordinatları eksik.`);
    const relative = command !== mode;
    const xy = (x, y) => relative ? [x + position[0], y + position[1]] : [x, y];
    let end;
    if (mode === 'H') end = [values[0] + (relative ? position[0] : 0), position[1]];
    else if (mode === 'V') end = [position[0], values[0] + (relative ? position[1] : 0)];
    else end = xy(...values.slice(-2));
    if (mode === 'M') {
      if (pen) throw new Error('SVG konturunu Z ile kapatın.');
      pen = new replicad.BlueprintSketcher();
      pen.movePointerTo(point(end));
      start = end;
      command = relative ? 'l' : 'L';
    } else {
      if (!pen) throw new Error('SVG konturu M komutuyla başlamalı.');
      if (mode === 'C') pen.bezierCurveTo(point(end), [point(xy(values[0], values[1])), point(xy(values[2], values[3]))]);
      else if (mode === 'Q') pen.bezierCurveTo(point(end), [point(xy(values[0], values[1]))]);
      else pen.lineTo(point(end));
    }
    position = end;
    index += count;
  }
  if (pen || !result.length) throw new Error('SVG en az bir kapalı kontur içermeli.');
  return result;
}

export function svgSolid({ svg, yollar, olcek = 1, kalinlik = 1 } = {}) {
  const scale = positive(olcek, 'olcek');
  const thickness = positive(kalinlik, 'kalinlik');
  if (svg !== undefined) {
    if (typeof svg !== 'string' || !/<svg\b/i.test(svg)) throw new Error('svg alanı SVG metni olmalı.');
    if (/\btransform\s*=|<(?:use|text|polygon|polyline|rect|circle|ellipse|image|mask|clipPath|defs)\b/i.test(svg)) {
      throw new Error('SVG önce düz, kapalı path konturlarına dönüştürülmeli.');
    }
    yollar = [...svg.matchAll(/<path\b[^>]*?\s+d\s*=\s*(["'])(.*?)\1/gi)].map(match => match[2]);
  }
  if (!Array.isArray(yollar) || !yollar.length || !yollar.every(value => typeof value === 'string')) {
    throw new Error('Logo en az bir kapalı SVG d yolu ister.');
  }
  const blueprints = yollar.flatMap(source => drawSvgContours(source, scale));
  return replicad.organiseBlueprints(blueprints).sketchOnPlane('XY').extrude(thickness);
}

export async function textSolid({ metin, fontDosyasi, boyut = 10, kalinlik = 1, harfAraligi = 0, hizalama = 'sol' } = {}) {
  const size = positive(boyut, 'boyut');
  const thickness = positive(kalinlik, 'kalinlik');
  if (typeof metin !== 'string' || !metin.trim() || /[\r\n]/.test(metin)) throw new Error('Metin tek satır ve boş olmayan bir dize olmalı.');
  if (!['sol', 'orta', 'sag'].includes(hizalama)) throw new Error('hizalama sol, orta veya sag olmalı.');
  if (!Number.isFinite(harfAraligi)) throw new Error('harfAraligi sonlu bir mm değeri olmalı.');
  const defaultFont = process.env.WINDIR ? path.join(process.env.WINDIR, 'Fonts', 'arial.ttf') : null;
  const fontFile = fontDosyasi ?? defaultFont;
  if (typeof fontFile !== 'string' || !/\.(ttf|otf)$/i.test(fontFile)) throw new Error('Bir TTF veya OTF fontDosyasi belirtin.');
  const file = await readFile(fontFile);
  const fontData = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  const font = await replicad.loadFont(fontData, path.resolve(fontFile));
  const fontFamily = path.resolve(fontFile);
  const advance = font.getAdvanceWidth(metin, size) + ([...metin].length - 1) * harfAraligi;
  const origin = hizalama === 'orta' ? -advance / 2 : hizalama === 'sag' ? -advance : 0;
  const options = { startX: origin, fontSize: size, fontFamily };
  if (harfAraligi === 0) return replicad.drawText(metin, options).sketchOnPlane('XY').extrude(thickness);
  let startX = origin;
  let drawing = null;
  for (const letter of metin) {
    if (letter.trim()) {
      const next = replicad.drawText(letter, { ...options, startX });
      drawing = drawing ? drawing.fuse(next) : next;
    }
    startX += font.getAdvanceWidth(letter, size) + harfAraligi;
  }
  return drawing.sketchOnPlane('XY').extrude(thickness);
}
