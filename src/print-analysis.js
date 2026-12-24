import { analyzeBinaryStl } from './mesh-report.js';
import { findMeshIntersections } from './mesh-intersection.js';

const defaults = Object.freeze({ name: 'Flashforge AD5X', sizeMm: [220, 220, 220], nozzleMm: 0.4, overhangDegrees: 45 });
const directions = ['X+', 'X-', 'Y+', 'Y-', 'Z+', 'Z-'];
const axes = [[1, 2], [0, 2], [0, 1]];

export function printProfile(input = {}) {
  const profile = { ...defaults, ...input };
  if (typeof profile.name !== 'string' || !Array.isArray(profile.sizeMm) || profile.sizeMm.length !== 3 ||
      !profile.sizeMm.every(value => Number.isFinite(value) && value > 0) ||
      !Number.isFinite(profile.nozzleMm) || profile.nozzleMm <= 0 ||
      !Number.isFinite(profile.overhangDegrees) || profile.overhangDegrees <= 0 || profile.overhangDegrees >= 90) {
    throw Object.assign(new Error('Yazıcı profili name, üç pozitif sizeMm değeri, pozitif nozzleMm ve 0–90 arası overhangDegrees ister.'), { status: 400 });
  }
  return profile;
}

function measurement(report) {
  const components = report.topology?.connectedComponents;
  const volumeMm3 = components?.every(item => item.closed && item.inconsistentOrientationEdges === 0)
    ? Math.abs(components.reduce((sum, item) => sum + item.signedVolumeMm3, 0)) : null;
  return { bounds: report.bounds, volumeMm3, triangles: report.triangles, topology: report.topology, checks: report.checks };
}

function sampleRays(bounds) {
  const fractions = [0.19, 0.39, 0.61, 0.81];
  return axes.map(([x, y]) => fractions.flatMap(i => fractions.map(j => ({
    u: bounds.min[x] + bounds.size[x] * i,
    v: bounds.min[y] + bounds.size[y] * j,
    hits: []
  }))));
}

function collectIntersections(rays, origin, u, v, axis) {
  const [x, y] = axes[axis];
  const determinant = u[x] * v[y] - u[y] * v[x];
  if (Math.abs(determinant) < 1e-12) return;
  for (const ray of rays) {
    const a = ray.u - origin[x], b = ray.v - origin[y];
    const s = (a * v[y] - b * v[x]) / determinant;
    const t = (b * u[x] - a * u[y]) / determinant;
    if (s >= -1e-8 && t >= -1e-8 && s + t <= 1 + 1e-8) ray.hits.push(origin[axis] + s * u[axis] + t * v[axis]);
  }
}

export function analyzePrint(stl, profile, previousStl) {
  const report = analyzeBinaryStl(stl);
  const model = measurement(report);
  if (!model.bounds || report.status === 'invalid') throw Object.assign(new Error('Geçersiz STL için baskı analizi yapılamadı.'), { status: 422 });
  const { bounds } = model;
  const oriented = directions.map((direction, index) => {
    const heightAxis = Math.floor(index / 2);
    const dims = [...axes[heightAxis].map(axis => bounds.size[axis]), bounds.size[heightAxis]];
    const swapped = [dims[1], dims[0], dims[2]];
    const overflow = size => size.reduce((total, value, axis) => total + Math.max(0, value - profile.sizeMm[axis]), 0);
    const sizeMm = overflow(dims) <= overflow(swapped) ? dims : swapped;
    return { direction, sizeMm, fits: overflow(sizeMm) < 1e-6, overhangAreaMm2: 0 };
  });
  const raySets = model.volumeMm3 !== null && model.triangles <= 120000 ? sampleRays(bounds) : null;
  const threshold = Math.cos(profile.overhangDegrees * Math.PI / 180);
  for (let offset = 84; offset < stl.length; offset += 50) {
    const points = [0, 1, 2].map(vertex => [0, 1, 2].map(axis => stl.readFloatLE(offset + 12 + 12 * vertex + 4 * axis)));
    const [origin, endU, endV] = points;
    const u = endU.map((value, index) => value - origin[index]);
    const v = endV.map((value, index) => value - origin[index]);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...normal);
    if (length === 0) continue;
    for (const [axis, component] of normal.entries()) {
      for (const [side, sign] of [1, -1].entries()) {
        const plate = sign === 1 ? bounds.min[axis] : bounds.max[axis];
        if (-sign * component / length > threshold && !points.every(point => Math.abs(point[axis] - plate) < 1e-4)) {
          oriented[axis * 2 + side].overhangAreaMm2 += length / 2;
        }
      }
      if (raySets) collectIntersections(raySets[axis], origin, u, v, axis);
    }
  }
  const spans = [];
  for (const { hits } of raySets?.flat() ?? []) {
    hits.sort((a, b) => a - b);
    const crossings = hits.filter((value, index) => index === 0 || Math.abs(value - hits[index - 1]) > 1e-5);
    if (crossings.length % 2) continue;
    for (let i = 0; i < crossings.length; i += 2) spans.push(crossings[i + 1] - crossings[i]);
  }
  const previous = previousStl ? measurement(analyzeBinaryStl(previousStl)) : null;
  const selfIntersection = findMeshIntersections(stl, model.triangles);
  return {
    schemaVersion: 1, method: 'geometry-only', profile, model, selfIntersection,
    fitsCurrentOrientation: oriented[4].fits,
    orientations: oriented,
    suggestedOrientation: oriented.filter(item => item.fits).sort((a, b) => a.overhangAreaMm2 - b.overhangAreaMm2)[0]?.direction ?? null,
    sampledThickness: {
      method: '48-axis-aligned-rays', solidIntervals: spans.length,
      minimumObservedMm: spans.length ? spans.reduce((smallest, value) => Math.min(smallest, value), Infinity) : null,
      intervalsBelowNozzle: spans.filter(value => value < profile.nozzleMm).length
    },
    comparison: previous?.bounds ? {
      sizeDeltaMm: bounds.size.map((value, axis) => value - previous.bounds.size[axis]),
      triangleDelta: model.triangles - previous.triangles,
      volumeDeltaMm3: model.volumeMm3 === null || previous.volumeMm3 === null ? null : model.volumeMm3 - previous.volumeMm3
    } : null,
    limitations: [
      'Yerel minimum duvar ya da detay kalınlığı örnek ışınların arasına düşebilir.',
      'Yüzey eğimi olası destek bölgelerini gösterir. Katman ve köprü davranışı hesaplanmaz.',
      'Kesişim taraması ortak köşesi bulunmayan üçgen çiftlerini inceler ve temas bildirebilir. Filament tüketimi ve baskı süresi ölçülmez.'
    ]
  };
}
