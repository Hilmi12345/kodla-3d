import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base=`http://127.0.0.1:${process.env.KODLA3D_PORT || 8765}`;
async function build(code) {
 const response=await fetch(`${base}/api/build`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'cad',code})});
 const result=await response.json();return {status:response.status,...result};
}
const parts=`const a=kutu({ad:'a',genislik:10,derinlik:10,yukseklik:10}); const b=kutu({ad:'b',genislik:10,derinlik:10,yukseklik:10}).tasi(8,0,0); const c=kutu({ad:'c',genislik:10,derinlik:10,yukseklik:10}).tasi(16,0,0);`;
for(const tail of ["return birlestir(a,b,c);","return birlestir(a,b,c,'uc-parca');"]){
 const result=await build(parts+tail);assert.equal(result.status,200,JSON.stringify(result));assert.ok(Math.abs(result.volume-2600)<.01);assert.ok(Math.abs(result.size[0]-26)<.01);assert.equal(result.solids,1);assert.equal(result.parts.filter(p=>p.type==='brep').length,3);console.log('Üç parçanın tamamı geometride ve ağaçta; hacim 2600 mm³.');
}
const legacy=await build(parts+"return birlestir(a,b,'eski-ad');");assert.equal(legacy.status,200);assert.equal(legacy.name,'eski-ad');assert.ok(Math.abs(legacy.volume-1800)<.01);
const invalid=await build(parts+'return cikar(a,b,c);');assert.equal(invalid.status,422);assert.match(invalid.error,/adı metin/);console.log('Eski adlandırma korundu; geçersiz ad kontrollü 422.');
if(process.argv.includes('--rampa')){
 const code=await readFile(new URL('./fixtures/dreame-rampa-v5-regression.js',import.meta.url),'utf8');
 for(const sol of [true,false]){
  const result=await build(code.replace('const SOL_PARCA = true;',`const SOL_PARCA = ${sol};`));
  assert.equal(result.status,200,JSON.stringify(result));assert.ok(result.volume>0);assert.ok(result.size[1]>=199.9&&result.size[2]>=49.9);assert.ok(result.parts.filter(p=>p.type==='brep').length>=195);assert.ok(result.files.stl&&result.files.step);console.log(JSON.stringify({rampa:sol?'sol':'sag',boyut:result.size,hacim:result.volume,katilar:result.solids,parcalar:result.parts.length,sureMs:result.profile.workerTotalMs,stl:result.files.stl}));
 }
}
