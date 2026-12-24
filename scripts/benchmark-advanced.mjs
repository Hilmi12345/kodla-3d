import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const base = process.env.KODLA3D_URL ?? 'http://127.0.0.1:8765';
const args = process.argv.slice(2);
const names = args.filter(value => !value.startsWith('--'));
const destination = args.find(value => value.startsWith('--out='))?.slice(6);
const all = await (await fetch(`${base}/api/examples`)).json();
const examples = all.filter(example => example.name.startsWith('benchmark-') && (!names.length || names.includes(example.name)));
assert.equal(examples.length, names.length || 6);
const results = [];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function build(example) {
  const start = performance.now();
  const response = await fetch(`${base}/api/build`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'cad', code: example.code, timeBudgetMs: 300000 })
  });
  return { response, result: await response.json(), durationMs: Math.round(performance.now() - start) };
}

async function artifactHashes(files) {
  const entries = Object.entries(files).filter(([format]) => ['stl', 'step', 'glb', '3mf'].includes(format));
  return Object.fromEntries(await Promise.all(entries.map(async ([format, url]) => {
    const file = await fetch(new URL(url, base));
    assert.equal(file.status, 200);
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.ok(bytes.length > 20);
    return [format, sha256(bytes)];
  })));
}

for (const example of examples) {
  const { response, result, durationMs } = await build(example);
  if (!response.ok) {
    results.push({ example: example.name, status: 'failed', durationMs, diagnostic: result.diagnostic, error: result.error });
    continue;
  }
  const hashes = await artifactHashes(result.files);
  const repeat = await build(example);
  const stable = repeat.response.ok && repeat.result.cache.hit && repeat.result.sourceHash === result.sourceHash &&
    JSON.stringify(hashes) === JSON.stringify(await artifactHashes(repeat.result.files));
  results.push({
    example: example.name, status: stable ? 'passed' : 'failed',
    durationMs, workerMs: Math.round(result.profile.workerTotalMs), peakSampledRssMiB: Math.round(result.profile.peakRssBytes / 1048576),
    solids: result.solids, sizeMm: result.size, triangles: result.mesh.triangles,
    boundaryEdges: result.meshReport.topology?.boundaryEdges ?? null,
    nonManifoldEdges: result.meshReport.topology?.nonManifoldEdges ?? null,
    outputHashes: hashes, sourceHash: result.sourceHash, byteIdenticalCacheReplay: stable
  });
}
const report = { schemaVersion: 1, at: new Date().toISOString(), results };
const json = JSON.stringify(report, null, 2);
if (destination) await writeFile(destination, `${json}\n`, 'utf8');
console.log(json);
if (results.some(entry => entry.status !== 'passed')) process.exitCode = 1;
