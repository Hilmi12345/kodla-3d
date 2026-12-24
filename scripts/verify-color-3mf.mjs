import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';

const base = process.env.KODLA3D_URL ?? 'http://127.0.0.1:8765';
const request = path => fetch(new URL(path, base));
async function build(code) {
  const response = await fetch(new URL('/api/build', base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, mode: 'cad' })
  });
  return { status: response.status, result: await response.json() };
}

const examples = await (await request('/api/examples')).json();
const sample = examples.find(example => example.name === 'renkli-rozet');
assert.ok(sample);
const { status, result } = await build(sample.code);
assert.equal(status, 200, result.detail);
assert.deepEqual(result.formats, ['stl', 'step', 'js', '3mf', 'glb']);
const colors = ['#203F66', '#F3B33D', '#F5EEE2'];
const coloredParts = result.parts.filter(part => part.color);
assert.deepEqual(coloredParts.map(part => part.color), colors);
assert.equal(Object.keys(result.partFiles).length, 3);
const glbResponse = await request(result.files.glb);
const glb = Buffer.from(await glbResponse.arrayBuffer());
assert.equal(glb.toString('ascii', 0, 4), 'glTF');
const glbJson = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
assert.equal(glbJson.meshes.length, 3);
assert.equal(glbJson.materials.length, 3);
assert.ok(glbJson.nodes.some(node => node.matrix?.[0] === 0.001));
for (const file of Object.values(result.partFiles)) {
  const partStl = Buffer.from(await (await request(file.url)).arrayBuffer());
  assert.equal(partStl.length, file.bytes);
  assert.equal(partStl.readUInt32LE(80), file.triangles);
}
assert.equal(result.meshReport.topology.boundaryEdges, 0);
assert.equal(result.meshReport.topology.nonManifoldEdges, 0);

const preview = await (await request(result.files.preview)).arrayBuffer();
const { vertices, indices, groups } = result.previewMesh;
const faces = new Int32Array(preview, vertices * 8 + indices * 4, groups * 3);
const owners = new Set();
let indexCount = 0;
for (let i = 0; i < faces.length; i += 3) {
  assert.equal(faces[i], indexCount);
  indexCount += faces[i + 1];
  const [owner] = result.faceSources[faces[i + 2]];
  owners.add(owner);
}
assert.equal(indexCount, indices);
assert.deepEqual(owners, new Set(coloredParts.map(part => part.id)));

const download = await request(result.files['3mf']);
assert.equal(download.status, 200);
assert.match(download.headers.get('content-disposition'), /model\.3mf/);
const bytes = new Uint8Array(await download.arrayBuffer());
assert.equal(bytes.length, result.fileSizes['3mf']);
const files = unzipSync(bytes);
assert.match(strFromU8(files['[Content_Types].xml']), /3dmanufacturing-3dmodel\+xml/);
assert.match(strFromU8(files['_rels/.rels']), /Target="\/3D\/3dmodel.model"/);
const model = strFromU8(files['3D/3dmodel.model']);
assert.match(model, /unit="millimeter"/);
assert.deepEqual([...model.matchAll(/displaycolor="(#[0-9A-F]{6})"/g)].map(match => match[1]), colors);
assert.deepEqual([...model.matchAll(/<object id="(\d+)" type="model" pid="1" pindex="(\d+)"/g)].map(match => match.slice(1)), [['2', '0'], ['3', '1'], ['4', '2']]);
assert.deepEqual([...model.matchAll(/<component objectid="(\d+)"/g)].map(match => match[1]), ['2', '3', '4']);
assert.match(model, /<build><item objectid="5"\/><\/build>/);

const meshes = [...model.matchAll(/<mesh>(.*?)<\/mesh>/g)];
assert.equal(meshes.length, 3);
for (const [index, [, mesh]] of meshes.entries()) {
  const z = [...mesh.matchAll(/<vertex[^>]* z="([^"]+)"\/>/g)].map(match => Number(match[1]));
  assert.ok(z.length > 3);
  const bounds = coloredParts[index].bounds;
  assert.ok(Math.abs(Math.min(...z) - bounds.min[2]) < 1e-5);
  assert.ok(Math.abs(Math.max(...z) - bounds.max[2]) < 1e-5);
  const triangles = [...mesh.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)];
  assert.ok(triangles.length > 3);
  assert.ok(triangles.every(match => match.slice(1).every(vertex => Number(vertex) < z.length)));
}

const repeated = await build(sample.code);
assert.equal(repeated.status, 200);
const repeatedDownload = await request(repeated.result.files['3mf']);
assert.deepEqual(new Uint8Array(await repeatedDownload.arrayBuffer()), bytes);

const twoColors = await build(sample.code.replace('#F5EEE2', '#F3B33D'));
assert.equal(twoColors.status, 200, twoColors.result.detail);
const twoColorFile = await request(twoColors.result.files['3mf']);
const twoColorModel = strFromU8(unzipSync(new Uint8Array(await twoColorFile.arrayBuffer()))['3D/3dmodel.model']);
assert.equal([...twoColorModel.matchAll(/displaycolor=/g)].length, 2);
assert.equal([...twoColorModel.matchAll(/pindex="1"/g)].length, 2);

const overlap = await build(sample.code.replace('.tasi(0, 0, 2)', '.tasi(0, 0, 1)'));
assert.equal(overlap.status, 422);
assert.match(overlap.result.error, /Taban.*Orta kat.*aynı hacmi/);
const invalid = await build(sample.code.replace('#F5EEE2', '#FFF'));
assert.equal(invalid.status, 422);
assert.match(invalid.result.error, /#RRGGBB/);

const plain = await build('return kutu();');
assert.deepEqual(plain.result.formats, ['stl', 'step', 'js']);
console.log('3MF: üç renk, ortak renk, mm, parça konumları, önizleme, önbellek ve hatalı girdiler doğrulandı.');
