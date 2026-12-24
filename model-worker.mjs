import { readFile, writeFile } from 'node:fs/promises';
import { writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import initOpenCascade from 'replicad-opencascadejs';
import * as replicad from 'replicad';
import * as cadApi from './src/model-api.js';
import { createOrganicAPI } from './src/organic-api.js';
import { MODEL_SCHEMA_VERSION } from './src/api-schema.js';
import { analyzeBinaryStl } from './src/mesh-report.js';
import { renderSixViewsPng } from './src/mesh-views.js';
import { createColor3mf } from './src/color-export.js';
import { buildDiagnostic, sourceLocation } from './src/build-diagnostics.js';
import { exportCadGlb } from './src/cad-glb.js';

const folder = process.argv[2];
const mode = process.argv[3] || 'cad';
const qualityName = process.argv[4] || 'normal';
const jobId = process.argv[5] || null;
const progressPath = process.argv[6] || null;
const cadMeshQualityName = process.argv[7] || 'normal';
const previewOnly = process.argv[8] === 'preview';
const MAX_OUTPUT_FILE_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_OUTPUT_BYTES = 250 * 1024 * 1024;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
let reservedOutputBytes = 0;
const qualityProfiles = { taslak: 1.4, normal: 0.8, ince: 0.55 };
const cadMeshProfiles = { taslak: { tolerance: 0.2, angularTolerance: 0.2 }, normal: { tolerance: 0.08, angularTolerance: 0.1 }, ince: { tolerance: 0.02, angularTolerance: 0.05 } };
const cadMeshQuality = cadMeshProfiles[cadMeshQualityName] || cadMeshProfiles.normal;
const startedAt = process.hrtime.bigint();
const phases = {};
const operations = [];
const engineName = mode === 'cad' ? 'Replicad / OpenCascade WASM' : 'Manifold SDF / WASM';
let activeOperation = null;
let validation = null;
let usedLocalAssets = false;
let activePhase = 'startup';
let phaseStartedAt = startedAt;
let peakRssBytes = process.memoryUsage().rss;
let peakHeapUsedBytes = process.memoryUsage().heapUsed;
function memorySnapshot() {
  const memory = process.memoryUsage();
  peakRssBytes = Math.max(peakRssBytes, memory.rss, process.resourceUsage().maxRSS * 1024);
  peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed);
  return { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, peakSampledRssBytes: peakRssBytes, peakSampledHeapUsedBytes: peakHeapUsedBytes };
}
const memorySampler = setInterval(memorySnapshot, 20);
function markPhase(name) {
  const now = process.hrtime.bigint();
  phases[activePhase] = Number(now - phaseStartedAt) / 1e6;
  activePhase = name;
  phaseStartedAt = now;
  writeProgress();
}
function writeProgress(status = 'running') {
  if (!progressPath) return;
  try {
    const now = process.hrtime.bigint();
    const completedPhasesMs = { ...phases, [activePhase]: Number(now - phaseStartedAt) / 1e6 };
    const tempPath = `${progressPath}.tmp`;
    writeFileSync(tempPath, JSON.stringify({
      jobId, status, stage: activePhase, elapsedMs: Number(now - startedAt) / 1e6, phasesMs: completedPhasesMs,
      engine: engineName, operation: activeOperation, memory: memorySnapshot(), geometry: validation
    }));
    renameSync(tempPath, progressPath);
  } catch {}
}

function observeOperations(api, categories) {
  const observed = { ...api };
  for (const [name, failureCode] of Object.entries(categories)) {
    if (typeof api[name] !== 'function') continue;
    observed[name] = (...args) => {
      const options = args[0];
      const part = options?.hedef ?? options?.parca ?? options?.ana ?? options;
      const values = options && typeof options === 'object' && !options.sekil && !options.field
        ? Object.fromEntries(Object.entries(options).flatMap(([key, value]) => {
          if (Array.isArray(value)) return [[key, { count: value.length }]];
          return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' ? [[key, value]] : [];
        }))
        : { argumentCount: args.length };
      const start = process.hrtime.bigint();
      const operation = {
        name, failureCode, part: part?.ad ? { id: part.id ?? null, name: part.ad } : null,
        parameters: values, source: sourceLocation(new Error().stack), startedMs: Number(start - startedAt) / 1e6
      };
      activeOperation = operation;
      if (name === 'yazi') usedLocalAssets = true;
      writeProgress();
      const end = () => {
        operation.elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
        if (operations.length === 200) operations.shift();
        operations.push({ ...operation, memory: memorySnapshot() });
        if (activeOperation === operation) activeOperation = null;
      };
      const reportError = error => {
        operation.elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
        return Object.assign(new Error(error?.message ?? String(error), { cause: error }), {
          operation, diagnosticCode: error?.diagnosticCode, validation: error?.validation
        });
      };
      try {
        const result = api[name](...args);
        if (result instanceof Promise) return result.catch(error => { throw reportError(error); }).finally(end);
        end();
        return result;
      } catch (error) {
        end();
        throw reportError(error);
      }
    };
  }
  return observed;
}
function validateSourceSyntax(source) {
  try { new Script(`async function __kodla3dModel() {\n${source}\n}`, { filename: 'model-source.js' }); }
  catch (error) {
    const match = error.stack?.match(/model-source\.js:(\d+)(?::(\d+))?/);
    if (match) { error.sourceLine = Number(match[1]) - 1; if (match[2]) error.sourceColumn = Number(match[2]); }
    throw error;
  }
}
// API bounds are conservative (nested smooth-union padding compounds). Shrink them with a field scan
// so the sampling budget reflects the real shape. A sample counts when its field is within one step
// of the surface; a 1.25-step margin covers the ≤0.87-step gap to the nearest sample (1-Lipschitz
// field). Pass 1 is coarse over the declared box; pass 2 rescans only thin slabs at the faces of
// that result with a 3× finer step. Never grows past the declared bounds.
function scanOrganicBounds(field, box, step, slab = Infinity) {
  const extent = box.max.map((v, i) => v - box.min[i]);
  const counts = extent.map(length => Math.ceil(length / step) + 1);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < counts[0]; i++) for (let j = 0; j < counts[1]; j++) for (let k = 0; k < counts[2]; k++) {
    const p = [i, j, k].map((n, axis) => Math.min(box.max[axis], box.min[axis] + n * step));
    if (slab !== Infinity && p.every((v, axis) => v - box.min[axis] > slab && box.max[axis] - v > slab)) continue;
    if (!(field(p) > -step)) continue;
    for (let axis = 0; axis < 3; axis++) { if (p[axis] < min[axis]) min[axis] = p[axis]; if (p[axis] > max[axis]) max[axis] = p[axis]; }
  }
  if (!Number.isFinite(min[0])) return null;
  return { min: min.map((v, axis) => Math.max(box.min[axis], v - 1.25 * step)), max: max.map((v, axis) => Math.min(box.max[axis], v + 1.25 * step)) };
}
function tightOrganicBounds(field, bounds) {
  const step = Math.max(...bounds.max.map((v, i) => v - bounds.min[i])) / 60;
  if (!(step > 0) || !Number.isFinite(step)) return bounds;
  const coarse = scanOrganicBounds(field, bounds, step);
  if (!coarse) return bounds;
  // Extremes sit within 2.25 coarse steps of the coarse box faces.
  return scanOrganicBounds(field, coarse, step / 3, 2.5 * step) || coarse;
}
function sha256(value) { return createHash('sha256').update(value).digest('hex'); }
function reserveOutput(name, bytes) {
  const size = typeof bytes === 'number' ? bytes : bytes?.byteLength;
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_OUTPUT_FILE_BYTES) throw new Error(`${name} çıktısı dosya sınırını aşıyor (en fazla ${Math.round(MAX_OUTPUT_FILE_BYTES / 1024 / 1024)} MiB).`);
  if (reservedOutputBytes + size > MAX_TOTAL_OUTPUT_BYTES) throw new Error(`Toplam çıktı sınırı aşılıyor (en fazla ${Math.round(MAX_TOTAL_OUTPUT_BYTES / 1024 / 1024)} MiB).`);
  reservedOutputBytes += size;
}
function temizSTL(bytes) {
  const input = Buffer.from(bytes);
  const count = input.readUInt32LE(80);
  if (input.length !== 84 + count * 50) throw new Error('STL üçgen tablosu tutarsız.');
  const output = Buffer.alloc(input.length);
  input.copy(output, 0, 0, 84);
  let kept = 0;
  for (let i = 0; i < count; i++) {
    const offset = 84 + i * 50;
    const vertices = [0, 1, 2].map(v => [0, 1, 2].map(a => input.readFloatLE(offset + 12 + v * 12 + a * 4)));
    const same = (a, b) => a.every((value, axis) => value === b[axis]);
    if (same(vertices[0], vertices[1]) || same(vertices[1], vertices[2]) || same(vertices[0], vertices[2])) continue;
    input.copy(output, 84 + kept * 50, offset, offset + 50);
    kept++;
  }
  output.writeUInt32LE(kept, 80);
  return { bytes: output.subarray(0, 84 + kept * 50), triangles: kept, removedDegenerate: count - kept };
}
function meshSnapshot(report) {
  const components = report.topology?.connectedComponents || [];
  const volumeMm3 = report.status === 'complete' && components.every(component => component.closed && Number.isFinite(component.signedVolumeMm3))
    ? components.reduce((total, component) => total + component.signedVolumeMm3, 0) : null;
  return { status: report.status, triangles: report.triangles, bounds: report.bounds, signedVolumeMm3: volumeMm3, connectedComponents: components.length, checks: report.checks, topology: report.topology };
}

function cadPreview(model) {
  const bodies = model.assemblyBodies ?? model.colorBodies;
  if (!bodies) return { ...model.sekil.mesh(cadMeshQuality), faceSources: model.faceSources };
  const meshes = bodies.map(({ part }) => ({
    mesh: part.sekil.mesh(cadMeshQuality),
    owner: part.rootId
  }));
  const vertices = new Float32Array(meshes.reduce((sum, { mesh }) => sum + mesh.vertices.length, 0));
  const normals = new Float32Array(vertices.length);
  const triangles = new Uint32Array(meshes.reduce((sum, { mesh }) => sum + mesh.triangles.length, 0));
  const faceGroups = [];
  const faceSources = {};
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const { mesh, owner } of meshes) {
    vertices.set(mesh.vertices, vertexOffset);
    normals.set(mesh.normals, vertexOffset);
    for (const [index, vertex] of mesh.triangles.entries()) triangles[indexOffset + index] = vertex + vertexOffset / 3;
    for (const group of mesh.faceGroups) {
      const faceId = faceGroups.length + 1;
      faceGroups.push({ start: indexOffset + group.start, count: group.count, faceId });
      faceSources[faceId] = [owner];
    }
    indexOffset += mesh.triangles.length;
    vertexOffset += mesh.vertices.length;
  }
  return { vertices, normals, triangles, faceGroups, faceSources, bodyMeshes: meshes.map(({ mesh }) => mesh) };
}

async function writeAssemblyFiles(model, bodyMeshes) {
  const sourceBodies = model.assemblyBodies ?? model.colorBodies;
  if (!sourceBodies) return { files: [], sizes: {}, parts: {} };
  const bodies = [];
  const parts = Object.create(null);
  for (const [index, { part, color }] of sourceBodies.entries()) {
    const raw = new Uint8Array(await part.sekil.blobSTL({ binary: true, ...cadMeshQuality }).arrayBuffer());
    reserveOutput('Parça STL', raw.byteLength);
    const { bytes } = temizSTL(raw);
    const report = analyzeBinaryStl(bytes);
    const topology = report.topology;
    if (report.status === 'invalid') throw new Error(`'${part.ad}' için geçerli STL üretilemedi.`);
    if (model.colorBodies && (!topology || report.status !== 'complete' || topology.boundaryEdges || topology.nonManifoldEdges ||
        topology.inconsistentOrientationEdges || report.checks.zeroAreaTriangles.count || report.checks.duplicateFaces.count)) {
      throw Object.assign(new Error(`'${part.ad}' katısının ağı kapalı ve tutarlı doğrulanamadı. 3MF için geometriyi veya CAD ağ toleransını kontrol edin.`), { diagnosticCode: 'NON_MANIFOLD' });
    }
    const filename = `part-${index + 1}.stl`;
    parts[part.rootId] = { filename, bytes: bytes.length, triangles: report.triangles, topology };
    await writeFile(path.join(folder, filename), bytes);
    if (model.colorBodies) bodies.push({ name: part.ad, color, stl: bytes });
  }
  const sizes = {};
  if (model.colorBodies) {
    const bytes = createColor3mf(model.ad, bodies);
    reserveOutput('3MF', bytes.byteLength);
    await writeFile(path.join(folder, 'model.3mf'), bytes);
    sizes['3mf'] = bytes.byteLength;
  }
  const glb = await exportCadGlb(model.ad, sourceBodies, bodyMeshes);
  reserveOutput('GLB', glb.byteLength);
  await writeFile(path.join(folder, 'model.glb'), glb);
  sizes.glb = glb.byteLength;
  return { files: Object.keys(sizes), sizes, parts };
}

async function writeCadPreview(model) {
  const mesh = cadPreview(model);
  const vertices = Float32Array.from(mesh.vertices);
  const normals = Float32Array.from(mesh.normals);
  const indices = Uint32Array.from(mesh.triangles);
  const groups = Int32Array.from(mesh.faceGroups.flatMap(group => [group.start, group.count, group.faceId]));
  const bytes = vertices.byteLength + normals.byteLength + indices.byteLength + groups.byteLength;
  reserveOutput('Önizleme ağı', bytes);
  await writeFile(path.join(folder, 'preview.bin'), Buffer.concat([
    Buffer.from(vertices.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer), Buffer.from(groups.buffer)
  ]));
  return {
    previewMesh: { vertices: vertices.length, indices: indices.length, groups: mesh.faceGroups.length, bytes },
    faceSources: mesh.faceSources,
    bodyMeshes: mesh.bodyMeshes
  };
}
function manifoldMeshToStl(shape) {
  const mesh = shape.getMesh();
  try {
    const count = mesh.triVerts.length / 3;
    if (!Number.isInteger(count) || count === 0) throw new Error('Organik model boş mesh üretti.');
    const output = Buffer.alloc(84 + count * 50);
    output.write('Kodla3D Manifold SDF mesh; mm', 0, 80, 'ascii');
    let kept = 0, removedDegenerate = 0;
    const vertex = index => {
      const offset = index * mesh.numProp;
      const value = [mesh.vertProperties[offset], mesh.vertProperties[offset + 1], mesh.vertProperties[offset + 2]];
      if (!value.every(Number.isFinite)) throw new Error('Organik mesh NaN/sonsuz koordinat içeriyor.');
      return value;
    };
    for (let i = 0; i < count; i++) {
      const a = vertex(mesh.triVerts[i * 3]);
      const b = vertex(mesh.triVerts[i * 3 + 1]);
      const c = vertex(mesh.triVerts[i * 3 + 2]);
      const u = b.map((v, k) => v - a[k]);
      const v = c.map((x, k) => x - a[k]);
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...normal);
      if (length === 0) { removedDegenerate++; continue; }
      const offset = 84 + kept * 50;
      for (let axis = 0; axis < 3; axis++) output.writeFloatLE(normal[axis] / length, offset + 4 + axis * 4);
      for (const [corner, point] of [a, b, c].entries()) for (let axis = 0; axis < 3; axis++) output.writeFloatLE(point[axis], offset + 12 + corner * 12 + axis * 4);
      kept++;
    }
    output.writeUInt32LE(kept, 80);
    return { bytes: output.subarray(0, 84 + kept * 50), triangles: kept, removedDegenerate };
  } finally {}
}
function topologyCounts(shape) {
  const mesh = shape.getMesh();
  try {
    const edges = new Map();
    for (let i = 0; i < mesh.triVerts.length; i += 3) {
      for (const [a, b] of [[mesh.triVerts[i], mesh.triVerts[i + 1]], [mesh.triVerts[i + 1], mesh.triVerts[i + 2]], [mesh.triVerts[i + 2], mesh.triVerts[i]]]) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
    const counts = [...edges.values()];
    return { boundaryEdges: counts.filter(count => count === 1).length, nonManifoldEdges: counts.filter(count => count > 2).length };
  } finally {}
}
let result;
let wasmInstance;
let outputShape;
try {
  markPhase('wasmInit');
  if (mode === 'cad') {
    if (!(cadMeshQualityName in cadMeshProfiles)) throw new Error('CAD ağ ayarı taslak, normal veya ince olmalı.');
    const wasm = await readFile(new URL('./node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url));
    wasmInstance = await initOpenCascade({ wasmBinary: wasm });
    replicad.setOC(wasmInstance);
    cadApi.setOpenCascadeKernel(wasmInstance);
  } else if (mode === 'organic') {
    const { instantiateManifold } = await import('manifold-3d/lib/wasm.js');
    wasmInstance = await instantiateManifold();
  } else throw new Error(`Bilinmeyen geometri modu: ${mode}.`);

  markPhase('sourceAndGeometry');
  const source = await readFile(path.join(folder, 'model.js'), 'utf8');
  validateSourceSyntax(source);
  let parameters = {};
  try { parameters = JSON.parse(await readFile(path.join(folder, 'parameters.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) throw new Error('Parametre dosyası JSON nesnesi olmalı.');
  if (mode === 'cad') {
    const run = new AsyncFunction('api', 'replicad', 'parameters', `"use strict"; const {kutu,silindir,birlestir,cikar,compound,topluCikar,topluBirlestir,topluKesisim,geometriDogrula,montaj,montajParcasiDegistir,renkliMontaj,daireselLoft,profilLoft,profilDondur,profilSupur,dogrusalDesen,yuzeyler,yuzeyNoktasi,yuzeyeHizala,yuzeyDeseni,yuzeyKonturu,yuzeyeDetay,yazi,svgLogo,duzlemleBol,daireselDesen,egriDeseni,degiskenSupur,geometriProjeksiyonu,kenarIsle,kabuk,gecmeBaglantisi,hacmeBol,Parca}=api; const referansProfili=({ad,yon='on',tolerans}={})=>{const c=parameters?.referans?.konturlar?.[yon];if(!c||!Array.isArray(c.noktalar)||c.noktalar.length<3)throw new Error('referansProfili: '+yon+' konturu parameters.referans.konturlar içinde yok.');if(tolerans!==undefined&&(!Number.isFinite(tolerans)||tolerans<0))throw new Error('referansProfili toleransı negatif olmayan mm olmalı.');return c.noktalar.map(p=>[...p]);};\n${source}\n;return typeof model !== 'undefined' ? model : null;`);
    const modelValue = await run(observeOperations(cadApi, {
      profilLoft: 'LOFT_FAILED', daireselLoft: 'LOFT_FAILED', profilSupur: 'SWEEP_FAILED',
      birlestir: 'BOOLEAN_FAILED', cikar: 'BOOLEAN_FAILED', renkliMontaj: 'INVALID_GEOMETRY',
      montaj: 'INVALID_PARAMETERS', montajParcasiDegistir: 'INVALID_PARAMETERS',
      compound: 'INVALID_GEOMETRY', topluCikar: 'BOOLEAN_FAILED', topluBirlestir: 'BOOLEAN_FAILED',
      topluKesisim: 'BOOLEAN_FAILED', geometriDogrula: 'INVALID_GEOMETRY',
      yuzeyNoktasi: 'INVALID_PARAMETERS', yuzeyeHizala: 'INVALID_PARAMETERS',
      yuzeyDeseni: 'INVALID_PARAMETERS', yuzeyKonturu: 'INVALID_PARAMETERS', yuzeyeDetay: 'BOOLEAN_FAILED',
      yazi: 'INVALID_PARAMETERS', svgLogo: 'INVALID_PARAMETERS', duzlemleBol: 'BOOLEAN_FAILED', degiskenSupur: 'SWEEP_FAILED', kenarIsle: 'INVALID_GEOMETRY', kabuk: 'INVALID_GEOMETRY', hacmeBol: 'BOOLEAN_FAILED',
      kutu: 'INVALID_PARAMETERS', silindir: 'INVALID_PARAMETERS'
    }), replicad, parameters);
    const model = modelValue instanceof cadApi.Parca ? modelValue : new cadApi.Parca('model', modelValue);
    outputShape = model.sekil;
    if (!outputShape || typeof outputShape.blobSTEP !== 'function' || outputShape.isNull) throw new Error('Kod bir Parca veya Replicad katı modeli döndürmeli: return model;');
    markPhase('validationAndMeasurement');
    const analyzer = new wasmInstance.BRepCheck_Analyzer(outputShape.wrapped, true);
    const valid = analyzer.IsValid(outputShape.wrapped);
    analyzer.delete();
    const volume = replicad.measureVolume(outputShape);
    validation = { valid, volumeMm3: Number.isFinite(volume) ? volume : null, solids: outputShape.solids.length };
    if (!valid || !Number.isFinite(volume) || volume <= 0 || !validation.solids) throw new Error('Geçerli, pozitif hacimli bir katı model üretilemedi.');
    const [min, max] = outputShape.boundingBox.bounds;
    const bbox = { min, max };
    if (previewOnly) {
      markPhase('previewMeshing');
      const preview = await writeCadPreview(model);
      result = {
        ok: true, schemaVersion: MODEL_SCHEMA_VERSION, geometryType: 'cad', unit: 'mm', name: model.ad || 'model',
        size: max.map((v, i) => v - min[i]), bbox, volume, solids: validation.solids, faces: outputShape.faces.length,
        geometryValidation: validation, outputMode: 'preview',
        engine: { name: engineName, version: '1.1.0' },
        quality: { preset: cadMeshQualityName, stlToleranceMm: cadMeshQuality.tolerance, angularTolerance: cadMeshQuality.angularTolerance },
        parts: model.nodes, faceSources: preview.faceSources, previewMesh: preview.previewMesh,
        parameters, formats: ['js'], sourceHash: sha256(source), ...(usedLocalAssets ? { localAssets: true } : {}),
        fileSizes: { preview: preview.previewMesh.bytes }
      };
    } else {
    markPhase('stlMeshingAndExport');
    const rawStlBytes = new Uint8Array(await outputShape.blobSTL({ binary: true, ...cadMeshQuality }).arrayBuffer());
    reserveOutput('STL', rawStlBytes.byteLength);
    const meshBeforeRepair = analyzeBinaryStl(rawStlBytes);
    const stl = temizSTL(rawStlBytes);
    const meshAfterRepair = analyzeBinaryStl(stl.bytes);
    if (meshAfterRepair.status === 'invalid') throw new Error('CAD STL boş veya sonlu olmayan koordinat içeriyor; dışa aktarım durduruldu.');
    const meshReport = { ...meshAfterRepair, repair: { applied: stl.removedDegenerate > 0, method: 'Yalnız aynı köşeleri tekrarlayan sıfır uzunluklu üçgenleri STL yazımında atar; toleransla vertex birleştirme veya agresif kapatma yok.', removedDegenerateTriangles: stl.removedDegenerate, before: meshSnapshot(meshBeforeRepair), after: meshSnapshot(meshAfterRepair) } };
    await writeFile(path.join(folder, 'model.stl'), stl.bytes);
    const visual = renderSixViewsPng(stl.bytes); reserveOutput('Altı görünüş PNG',visual.bytes.length); await writeFile(path.join(folder,'views.png'),visual.bytes);
    const preview = await writeCadPreview(model);
    markPhase('stepExport');
    const assemblyBodies = model.assemblyBodies ?? model.colorBodies;
    const step = assemblyBodies
      ? replicad.exportSTEP(assemblyBodies.map(({ part, color }) => ({ shape: part.sekil, name: part.ad, color })), { unit: 'MM', modelUnit: 'MM' })
      : outputShape.blobSTEP();
    const stepBytes = new Uint8Array(await step.arrayBuffer());
    reserveOutput('STEP', stepBytes.byteLength);
    markPhase('diskWrite');
    await writeFile(path.join(folder, 'model.step'), stepBytes);
    const assemblyFiles = await writeAssemblyFiles(model, preview.bodyMeshes);
    result = {
      ok: true, schemaVersion: MODEL_SCHEMA_VERSION, geometryType: 'cad', unit: 'mm', name: model.ad || 'model',
      geometryValidation: validation,
      ...(usedLocalAssets ? { localAssets: true } : {}),
      size: max.map((v, i) => v - min[i]), bbox, volume, solids: outputShape.solids.length, faces: outputShape.faces.length,
      mesh: { triangles: stl.triangles, removedDegenerate: stl.removedDegenerate },
      meshReport, visual:{ format:'png', file:'views.png', width:visual.width, height:visual.height, cameras:visual.cameras, triangles:visual.triangles, renderer:visual.renderer, bytes:visual.bytes.length },
      engine: { name: 'Replicad / OpenCascade WASM', version: '1.1.0' }, quality: { preset: cadMeshQualityName, stlToleranceMm: cadMeshQuality.tolerance, angularTolerance: cadMeshQuality.angularTolerance },
      parts: model.nodes.map(node => ({ ...node, solids: node.id === model.rootId ? outputShape.solids.length : undefined, bounds: node.id === model.rootId ? { min, max } : node.bounds })),
      faceSources: preview.faceSources,
      previewMesh: preview.previewMesh,
      parameters,
      formats: ['stl', 'step', 'js', ...assemblyFiles.files], warnings: [], sourceHash: sha256(source),
      ...(assemblyBodies ? { partFiles: assemblyFiles.parts } : {}),
      fileSizes: { stl: stl.bytes.length, step: stepBytes.length, preview: preview.previewMesh.bytes, ...assemblyFiles.sizes }
    };
    }
  } else {
    const api = createOrganicAPI();
    const run = new AsyncFunction('api', 'parameters', `"use strict"; const {OrganikParca,kure,elipsoid,kapsul,kesitZinciri,siluetHacmi,yumusakBirlestir,yumusakCikar,grup,gorunum,tasi,donustur,simetrik,parcaBul,parcaDegistir,bolgeselSekillendir,egriDetayi,gozKapagi,dudakCizgisi,yeleTutami,burunDeligi}=api;\n${source}\n;return typeof model !== 'undefined' ? model : null;`);
    const model = await run(observeOperations(api, {
      kesitZinciri: 'INVALID_PARAMETERS', siluetHacmi: 'INVALID_PARAMETERS',
      yumusakBirlestir: 'INVALID_GEOMETRY', yumusakCikar: 'INVALID_GEOMETRY'
    }), parameters);
    if (!(model instanceof api.OrganikParca)) throw new Error('Organik modda kod OrganikParca döndürmeli: return model;');
    if (!model.visible) throw new Error('Model görünür değil; STL için en az bir görünür parça gerekir.');
    if (!(qualityName in qualityProfiles)) throw new Error('Kalite taslak, normal veya ince olmalı.');
    const edgeLengthMm = qualityProfiles[qualityName];
    const bounds = tightOrganicBounds(model.field, model.bounds);
    const extent = bounds.max.map((v, i) => v - bounds.min[i]);
    const estimatedGridCells = extent.reduce((product, length) => product * Math.ceil(length / edgeLengthMm), 1) * 2;
    const maxGridCells = 9_000_000;
    if (!Number.isFinite(estimatedGridCells) || estimatedGridCells > maxGridCells) throw new Error(`Organik örnekleme bütçesi aşıldı (${Math.ceil(estimatedGridCells).toLocaleString('tr-TR')} hücre tahmini; sınır ${maxGridCells.toLocaleString('tr-TR')}). Taslak kalite seçin veya modeli küçültün.`);
    // The level-set grid must fully enclose the model; sample all 26 points on its box boundary.
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) {
      if (x !== 0 && x !== 2 && y !== 0 && y !== 2 && z !== 0 && z !== 2) continue;
      const point = [0, 1, 2].map((axis, i) => bounds.min[axis] + (bounds.max[axis] - bounds.min[axis]) * [x, y, z][i] / 2);
      if (model.field(point) > 1e-6) throw new Error('Organik model örnekleme sınırına taşıyor; bounds içine sığdırın.');
    }
    markPhase('levelSetAndMeshing');
    outputShape = wasmInstance.Manifold.levelSet(model.field, bounds, edgeLengthMm);
    markPhase('validationAndMeasurement');
    const manifoldStatus = String(outputShape.status());
    const organicVolume = outputShape.volume();
    const organicValid = manifoldStatus === 'NoError' && !outputShape.isEmpty() && Number.isFinite(organicVolume) && organicVolume > 0;
    validation = { valid: organicValid, engineStatus: manifoldStatus, volumeMm3: Number.isFinite(organicVolume) ? organicVolume : null };
    if (!organicValid) throw Object.assign(new Error(`Manifold geçerli hacim üretemedi: ${manifoldStatus}.`), {
      diagnosticCode: /notmanifold/i.test(manifoldStatus) ? 'NON_MANIFOLD' : 'INVALID_GEOMETRY'
    });
    const components = outputShape.decompose();
    const solidCount = components.length;
    for (const component of components) component.delete();
    const bbox = outputShape.boundingBox();
    const size = bbox.max.map((v, i) => v - bbox.min[i]);
    const volume = outputShape.volume();
    const topology = topologyCounts(outputShape);
    markPhase('stlMeshingAndExport');
    const stl = manifoldMeshToStl(outputShape);
    reserveOutput('STL', stl.bytes.byteLength);
    const visual = renderSixViewsPng(stl.bytes); reserveOutput('Altı görünüş PNG',visual.bytes.length);
    const organicMeshReport = analyzeBinaryStl(stl.bytes);
    if (organicMeshReport.status === 'invalid') throw new Error('Organik STL boş veya sonlu olmayan koordinat içeriyor; dışa aktarım durduruldu.');
    const organicSnapshot = meshSnapshot(organicMeshReport);
    const meshReport = { ...organicMeshReport, repair: { applied: stl.removedDegenerate > 0, method: 'Yalnız sıfır alanlı üçgenler STL yazımında atlanır; vertex birleştirme veya agresif kapatma yok.', removedDegenerateTriangles: stl.removedDegenerate, before: { ...organicSnapshot, triangles: stl.triangles + stl.removedDegenerate }, after: organicSnapshot } };
    markPhase('diskWrite');
    await writeFile(path.join(folder, 'model.stl'), stl.bytes);
    await writeFile(path.join(folder,'views.png'),visual.bytes);
    result = {
      ok: true, schemaVersion: MODEL_SCHEMA_VERSION, apiVersion: api.apiVersion, geometryType: 'organic', unit: 'mm', name: model.ad,
      geometryValidation: validation,
      size, bbox, volume, components: solidCount, faces: 0,
      mesh: { triangles: stl.triangles, removedDegenerate: stl.removedDegenerate, surfaceComponents: solidCount, ...topology },
      meshReport, visual:{ format:'png', file:'views.png', width:visual.width, height:visual.height, cameras:visual.cameras, triangles:visual.triangles, renderer:visual.renderer, bytes:visual.bytes.length },
      engine: { name: 'Manifold SDF / WASM', version: '3.5.4' },
      quality: { preset: qualityName, edgeLengthMm, estimatedGridCells, maxGridCells },
      parts: model.nodes.map(node => ({ id: node.id, name: node.name, type: node.type, sourceId: node.sourceId, groupId: node.groupId, visible: node.visible, locked: node.locked, transforms: node.transforms, operations: node.operations, parameters: node.parameters, bounds: node.bounds, components: node.id === model.id ? solidCount : undefined })),
      parameters,
      formats: ['stl', 'js'], warnings: ['Organik geometri üçgen mesh kaynağıdır; parametrik STEP üretmez.', 'SDF elipsoid uzaklığı yaklaşık, küre ve kapsül alanları analitik olarak tanımlıdır.'],
      sourceHash: sha256(source), fileSizes: { stl: stl.bytes.length }
    };
  }
} catch (error) {
  const diagnostic = buildDiagnostic({
    error, operation: error.operation, stage: activePhase, engine: engineName, geometry: error.validation ?? validation,
    elapsedMs: Number(process.hrtime.bigint() - startedAt) / 1e6, memory: memorySnapshot()
  });
  result = {
    ok: false, error: diagnostic.message, detail: diagnostic.stack,
    sourceLine: Number.isInteger(error.sourceLine) ? error.sourceLine : null,
    sourceColumn: Number.isInteger(error.sourceColumn) ? error.sourceColumn : null, diagnostic
  };
} finally {
  if (outputShape?.delete) outputShape.delete();
  clearInterval(memorySampler);
}
markPhase('resultWrite');
peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
peakHeapUsedBytes = Math.max(peakHeapUsedBytes, process.memoryUsage().heapUsed);
const finishedAt = process.hrtime.bigint();
phases[activePhase] = Number(finishedAt - phaseStartedAt) / 1e6;
result.profile = { phasesMs: phases, workerTotalMs: Number(finishedAt - startedAt) / 1e6, peakRssBytes, peakHeapUsedBytes, memorySamplingIntervalMs: 20, operations };
await writeFile(path.join(folder, 'result.json'), JSON.stringify(result));
writeProgress(result.ok ? 'completed' : 'failed');



