import assert from 'node:assert/strict';

const base = process.env.KODLA3D_URL ?? 'http://127.0.0.1:8765';
async function build(code, options = {}) {
  const response = await fetch(`${base}/api/build`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, ...options })
  });
  return { status: response.status, result: await response.json() };
}
async function expectBuild(code, options) {
  const { status, result } = await build(code, options);
  assert.equal(status, 200, result.detail || result.error);
  return result;
}

const batch = await expectBuild(`
const hedef = kutu({ genislik: 20, derinlik: 10, yukseklik: 4 });
const kesici = x => kutu({ ad: 'Pencere ' + x, genislik: 2, derinlik: 2, yukseklik: 5 }).tasi(x, 0, -0.5);
const sonuc = topluCikar({ hedef, kesiciler: [kesici(-3), kesici(3), kesici(200)] });
if (!geometriDogrula({ parca: sonuc }).valid) throw Error('Geçersiz doğrulama');
return sonuc;`);
assert.ok(Math.abs(batch.volume - 768) < 0.001);
assert.equal(batch.solids, 1);
assert.ok(batch.parts.every(part => part.name !== 'Pencere 200'));
assert.equal(batch.profile.operations.find(operation => operation.name === 'topluCikar').parameters.kesiciler.count, 3);

await expectBuild(`
const hedef = silindir({ cap: 20, yukseklik: 12 });
const yuzey = yuzeyler({parca: hedef}).find(yuzey => yuzey.tur === 'CYLINDRE' || yuzey.tur === 'CYLINDER').index;
const frame = yuzeyNoktasi({parca: hedef,yuzey,uv:[0.25,0.5]});
if (Math.abs(Math.abs(frame.egrilik.ortalamaMm) - 0.05) > 0.001) throw Error('Silindir eğriliği yanlış');
const detay = kutu({genislik: 2,derinlik: 2,yukseklik: 4});
const kesiciler = yuzeyDeseni({parca:detay,hedef,yuzey,noktalar:[[0.25,0.5],[0.75,0.5]],mesafe:-2});
const sonuc = topluCikar({hedef,kesiciler});
if (!(geometriDogrula({parca:sonuc}).volumeMm3 < Math.PI * 1200)) throw Error('Detay kesmedi');
return sonuc;`);

await expectBuild(`return profilSupur({profil:[[-1,-1],[1,-1],[1,1],[-1,1]],
  yol:[[0,0,0],[0,0,6],[5,0,12],[9,0,18]],egri:'bezier'});`);

const sweep = await expectBuild(`
const kare = r => [[-r,-r],[r,-r],[r,r],[-r,r]];
return degiskenSupur({
  yol:[[0,0,0],[0,0,9],[0,0,18]], egri:'bezier',
  kesitler:[{t:0,profil:kare(2)},{t:0.5,profil:kare(3)},{t:1,profil:kare(1)}]
});`);
assert.ok(sweep.volume > 250 && sweep.size[2] >= 17.99);

const patterns = await expectBuild(`
const plug = gecmeBaglantisi({cap:3,boy:4,tolerans:0.15}).pim;
const round = daireselDesen({parca:plug.tasi(12,0,0),adet:3});
const curve = egriDeseni({parca:plug,yol:[[0,0,20],[0,4,28],[0,8,36]],egri:'bezier',adet:3});
const profile = geometriProjeksiyonu({parca:plug});
if (!profile.visible) throw Error('Projeksiyon boş');
return compound({parcalar:[...round,...curve]});`);
assert.equal(patterns.solids, 6);

const shell = await expectBuild(`
const part = kutu({genislik:20,derinlik:20,yukseklik:12});
const top = yuzeyler({parca:part}).sort((a,b)=>b.merkez[2]-a.merkez[2])[0];
return kabuk({parca:part,yuzey:top.index,kalinlik:2});`);
assert.ok(shell.volume < 4800);

const assembly = await expectBuild(`
const taban = kutu({ad:'Taban', genislik:4, derinlik:4, yukseklik:2});
const parcali = montaj({parcalar:[{parca:taban,id:'taban',malzeme:'PLA',filament:'A1'},
  {parca:silindir({cap:3,yukseklik:4}),id:'kapak',renk:'#F3B33D',konum:[12,0,0],donus:[0,0,20]}]});
return montajParcasiDegistir({hedef:parcali,id:'kapak',parca:silindir({ad:'Yeni kapak',cap:4,yukseklik:5})});`);
assert.equal(assembly.solids, 2);
assert.equal(assembly.parts.find(part => part.id === 'taban').material, 'PLA');
assert.equal(assembly.parts.find(part => part.id === 'kapak').name, 'Yeni kapak');
assert.ok(assembly.partFiles.kapak.url);
assert.ok(assembly.files.glb);

const logo = await expectBuild(`
return svgLogo({ yollar: ['M0 0 H10 V10 H0 Z M3 3 H7 V7 H3 Z'], kalinlik: 2 });`);
assert.ok(Math.abs(logo.volume - 168) < 0.001, logo.volume);

if (process.env.WINDIR) {
  const text = await expectBuild(`return await yazi({metin:'KAFİ O', boyut:12, kalinlik:2, hizalama:'orta'});`);
  assert.ok(text.solids >= 5 && text.size[2] > 1.9);
}

const split = await expectBuild(`
const [alt, ust] = hacmeBol({parca:kutu({genislik:20,derinlik:20,yukseklik:250})});
return compound({parcalar:[alt,ust.tasi(25,0,-125)]});`);
assert.equal(split.solids, 2);
const inspect = await fetch(`${base}/api/analyze`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    runId: split.files.stl.split('/')[3], previousRunId: batch.files.stl.split('/')[3],
    profile: { name: 'Test', sizeMm: [100, 100, 120] }
  })
});
const analysis = await inspect.json();
assert.equal(inspect.status, 200, analysis.detail);
assert.equal(analysis.fitsCurrentOrientation, false);
assert.ok(analysis.sampledThickness.minimumObservedMm > 0);
assert.ok(analysis.comparison.triangleDelta !== null);
assert.equal(analysis.selfIntersection.status, 'none-detected');
const crossing = await expectBuild(`
const a=kutu({genislik:10,derinlik:10,yukseklik:10});
const b=kutu({genislik:10,derinlik:10,yukseklik:10}).tasi(4,3,2);
return compound({parcalar:[a,b]});`);
const crossingAnalysis = await (await fetch(`${base}/api/analyze`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId: crossing.runId })
})).json();
assert.equal(crossingAnalysis.selfIntersection.status, 'intersections-detected');

const invalid = await build(`const p = [[0,0],[4,4],[0,4],[4,0]];
return profilLoft({ad:'Çapraz', kesitler:[{z:0,noktalar:p},{z:5,noktalar:p}]});`);
assert.equal(invalid.status, 422);
assert.equal(invalid.result.diagnostic.code, 'SELF_INTERSECTION');
assert.equal(invalid.result.diagnostic.operation, 'profilLoft');
assert.equal(invalid.result.diagnostic.part.name, 'Çapraz');
assert.equal(invalid.result.diagnostic.source.line, 2);

const expired = await build(`const until = Date.now() + 3000; while (Date.now() < until) {} return kutu();`, { timeBudgetMs: 1000 });
assert.equal(expired.status, 408);
assert.equal(expired.result.diagnostic.code, 'TIMEOUT');
assert.ok(expired.result.diagnostic.memory.rssBytes > 0);
await expectBuild('return kutu();');
console.log('Toplu Boolean, UV/eğrilik, eğri süpürme, montaj, tanılama ve zaman aşımı toparlanması geçti.');
