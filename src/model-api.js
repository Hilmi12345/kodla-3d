import * as r from 'replicad';
import { svgSolid, textSolid } from './cad-artwork.js';

let ocKernel = null;
let generatedPartId = 0;
const primitiveCache = new Map();
export function setOpenCascadeKernel(kernel) {
  for (const shape of primitiveCache.values()) shape.delete();
  primitiveCache.clear();
  ocKernel = kernel;
  generatedPartId = 0;
}
function primitive(name, dimensions, factory) {
  const key = `${name}:${dimensions.join(',')}`;
  if (!primitiveCache.has(key)) {
    if (primitiveCache.size === 128) {
      const oldest = primitiveCache.keys().next().value;
      primitiveCache.get(oldest).delete();
      primitiveCache.delete(oldest);
    }
    primitiveCache.set(key, factory(...dimensions));
  }
  return primitiveCache.get(key).clone();
}
function shapeBounds(shape) {
  const [min, max] = shape.boundingBox.bounds;
  return { min: [...min], max: [...max] };
}

function stablePartId(name) {
  const base = String(name || 'parca').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'parca';
  return `${base}-${++generatedPartId}`;
}
function requireParca(value, label = 'model') {
  if (!(value instanceof Parca)) throw new Error(`${label} bir Parca olmalı; parça kimliğini korumak için birlestir/cikar API'sini kullanın.`);
  return value;
}
function historyFaces(list) {
  const items = new ocKernel.NCollection_List_TopoDS_Shape(list);
  const shapes = [];
  while (!items.IsEmpty()) { shapes.push(items.First()); items.RemoveFirst(); }
  items.delete(); list.delete();
  return shapes;
}
function validatePartName(name) {
  if (typeof name !== 'string') throw new Error('Parça ve işlem adı metin olmalı.');
}

function groupedPart(name, shape, parts, type, operationId, faceSources) {
  const roots = new Set(parts.map(part => part.rootId));
  const nodes = parts.flatMap(part => part.nodes.map(node => ({
    ...node, groupId: roots.has(node.id) ? operationId : node.groupId
  })));
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) throw new Error(`'${name}' ağacında yinelenen parça kimliği var.`);
  nodes.push({
    id: operationId, name, type, sourceId: null, groupId: null, visible: true, locked: false,
    parameters: { sourceIds: [...roots] }, bounds: shapeBounds(shape)
  });
  return new Parca(name, shape, { id: operationId, rootId: operationId, nodes, faceSources });
}

function booleanParts(target, tools, name, operation) {
  validatePartName(name);
  const operationId = stablePartId(name);
  const constructors = {
    union: ocKernel.BRepAlgoAPI_Fuse,
    cut: ocKernel.BRepAlgoAPI_Cut,
    intersection: ocKernel.BRepAlgoAPI_Common
  };
  const builder = new constructors[operation]();
  const argumentList = new ocKernel.NCollection_List_TopoDS_Shape();
  const toolList = new ocKernel.NCollection_List_TopoDS_Shape();
  let shape;
  let resultFaces = [];
  try {
    argumentList.Append(target.sekil.wrapped);
    for (const tool of tools) toolList.Append(tool.sekil.wrapped);
    builder.SetArguments(argumentList);
    builder.SetTools(toolList);
    builder.SetUseOBB(true);
    builder.SetNonDestructive(true);
    builder.SetToFillHistory(true);
    builder.Build();
    if (builder.HasErrors()) throw new Error(`OpenCascade '${name}' işleminde başarısız oldu (${tools.length} araç).`);
    builder.SimplifyResult(true, true, 0.001);
    shape = r.cast(builder.Shape());
    if (!shape.solids.length) throw Object.assign(new Error(`'${name}' işlemi hacimli katı bırakmadı.`), { diagnosticCode: 'INVALID_GEOMETRY' });
    resultFaces = shape.faces;
    const candidates = new Map();
    for (const face of resultFaces) {
      const key = String(face.hashCode);
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(face);
    }
    const ownersByHash = new Map();
    const addOwners = (raw, owners) => {
      const key = String(ocKernel.ReplicadShapeHasher.HashCode(raw, 2147483647));
      if (candidates.get(key)?.some(face => face.wrapped.IsSame(raw))) {
        if (!ownersByHash.has(key)) ownersByHash.set(key, new Set());
        for (const owner of owners) ownersByHash.get(key).add(owner);
      }
    };
    for (const [index, part] of [target, ...tools].entries()) {
      for (const face of part.sekil.faces) {
        try {
          const owners = part.faceSources[String(face.hashCode)] || [part.id];
          const cutTool = index > 0 && operation === 'cut';
          for (const raw of historyFaces(builder.Modified(face.wrapped))) {
            try { addOwners(raw, cutTool ? [part.id] : owners); } finally { raw.delete(); }
          }
          if (!builder.IsDeleted(face.wrapped)) addOwners(face.wrapped, owners);
          if (cutTool) for (const raw of historyFaces(builder.Generated(face.wrapped))) {
            try { addOwners(raw, [part.id]); } finally { raw.delete(); }
          }
        } finally { face.delete(); }
      }
    }
    const faceSources = Object.fromEntries(resultFaces.map(face => {
      const key = String(face.hashCode);
      return [key, [...(ownersByHash.get(key) || [operationId])]];
    }));
    const result = groupedPart(name, shape, [target, ...tools], operation, operationId, faceSources);
    shape = null;
    return result;
  } finally {
    for (const face of resultFaces) face.delete();
    shape?.delete();
    builder.delete();
    toolList.delete();
    argumentList.delete();
  }
}

function pozitif(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`${name} sıfırdan büyük bir sayı olmalı.`);
  return value;
}
function sonlu(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${name} sonlu bir sayı olmalı.`);
  return value;
}
function nokta(value, name) {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${name} [x, y, z] biçiminde olmalı.`);
  return value.map((item, index) => sonlu(item, `${name}[${index}]`));
}
function crossProduct(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function unitVector(value, label) {
  const length = Math.hypot(...value);
  if (length < 1e-12) throw new Error(`${label} hesaplanamadı.`);
  return value.map(component => component / length);
}
function coordinates(value) { return [value.X(), value.Y(), value.Z()]; }
function signedContourArea(points, label) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const sign = value => Math.abs(value) < 1e-8 ? 0 : Math.sign(value);
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-8) throw new Error(`${label} içinde sıfır uzunluklu kenar var.`);
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const c = points[j], d = points[(j + 1) % points.length];
      const overlap = [0, 1].every(axis =>
        Math.max(a[axis], b[axis]) >= Math.min(c[axis], d[axis]) &&
        Math.max(c[axis], d[axis]) >= Math.min(a[axis], b[axis]));
      if (overlap && sign(cross(a, b, c)) * sign(cross(a, b, d)) <= 0 && sign(cross(c, d, a)) * sign(cross(c, d, b)) <= 0) {
        throw Object.assign(new Error(`${label} konturu kendi kendini kesiyor.`), { diagnosticCode: 'SELF_INTERSECTION' });
      }
    }
  }
  return points.reduce((area, point, index) => area + cross([0, 0], point, points[(index + 1) % points.length]), 0);
}
function yonDegeri(value) {
  const named = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
  const direction = named[value] || nokta(value, 'eksen');
  if (Math.hypot(...direction) === 0) throw new Error('eksen yönü sıfır olamaz.');
  return direction;
}
function hataMetni(error) {
  return typeof error?.message === 'string' ? error.message : typeof error === 'string' ? error : 'OpenCascade işlemi geometri nedeniyle tamamlanamadı.';
}

export class Parca {
  constructor(ad, sekil, options = {}) {
    validatePartName(ad);
    this.ad = ad;
    if (sekil instanceof Parca) {
      this.sekil = sekil.sekil;
      this.id = options.id || sekil.id;
      this.rootId = options.rootId || sekil.rootId;
      this.nodes = options.nodes || sekil.nodes.map(node => ({ ...node }));
      this.faceSources = options.faceSources || { ...sekil.faceSources };
      return;
    }
    this.sekil = sekil;
    this.id = options.id || stablePartId(ad);
    this.rootId = options.rootId || this.id;
    this.nodes = options.nodes || [{ id: this.id, name: ad, type: 'brep', sourceId: null, groupId: null, visible: true, locked: false, parameters: options.parameters || {}, bounds: shapeBounds(sekil) }];
    this.faceSources = options.faceSources || Object.fromEntries((sekil?.faces || []).map(face => [String(face.hashCode), [this.id]]));
  }
  yuvarlat(yaricap, yon = 'Z') {
    const amount = pozitif(yaricap, 'yaricap');
    try { return new Parca(this.ad, this.sekil.fillet(amount, e => e.inDirection(yon))); }
    catch (error) { throw new Error(`Yuvarlatma ${amount} mm (${yon} yönü) '${this.ad}' parçasında uygulanamadı: ${hataMetni(error)}`); }
  }
  icini_bosalt(duvar = 3) {
    const amount = pozitif(duvar, 'duvar');
    const top = this.sekil.boundingBox.bounds[1][2];
    const originalVolume = r.measureVolume(this.sekil);
    try {
      const shape = this.sekil.shell(amount, f => f.inPlane('XY', top));
      const resultVolume = r.measureVolume(shape);
      if (!(resultVolume < originalVolume - Math.max(1e-8, originalVolume * 1e-9))) {
        throw new Error(`İç hacim oluşmadı (önce ${originalVolume} mm³, sonra ${resultVolume} mm³); duvar kalınlığını küçültüp açık üst yüzeyi kontrol edin.`);
      }
      return new Parca(this.ad, shape);
    } catch (error) { throw new Error(`İç boşaltma ${amount} mm duvarla '${this.ad}' parçasında başarısız: ${hataMetni(error)}`); }
  }
  tasi(x = 0, y = 0, z = 0) { return new Parca(this.ad, this.sekil.clone().translate(x, y, z)); }
  delik_ac(cap, konumlar = [[0, 0]]) {
    pozitif(cap, 'cap');
    if (!Array.isArray(konumlar) || konumlar.length === 0) throw new Error('delik_ac en az bir global XY [x, y] koordinatı ister.');
    const [min, max] = this.sekil.boundingBox.bounds;
    let shape = this.sekil;
    for (const [index, point] of konumlar.entries()) {
      if (!Array.isArray(point) || point.length !== 2) throw new Error(`konumlar[${index}] global XY [x, y] biçiminde olmalı.`);
      const [x, y] = point.map((value, axis) => sonlu(value, `konumlar[${index}][${axis}]`));
      const cutter = r.makeCylinder(cap / 2, max[2] - min[2] + 2, [x, y, min[2] - 1]);
      try { shape = shape.cut(cutter); }
      catch (error) { throw new Error(`Delik ${index + 1} (global XY ${x}, ${y}; çap ${cap} mm) '${this.ad}' parçasında açılamadı: ${error.message}`); }
    }
    return new Parca(this.ad, shape);
  }
  dondur(aci, eksen = 'Z', merkez = [0, 0, 0]) {
    const angle = sonlu(aci, 'aci');
    const origin = nokta(merkez, 'merkez');
    return new Parca(this.ad, this.sekil.clone().rotate(angle, origin, yonDegeri(eksen)));
  }
  ayna(duzlem = 'YZ', merkez = [0, 0, 0]) {
    if (!['XY', 'YZ', 'XZ'].includes(duzlem)) throw new Error('Ayna düzlemi XY, XZ veya YZ olmalı.');
    return new Parca(this.ad, this.sekil.clone().mirror(duzlem, nokta(merkez, 'merkez')));
  }
  pah(yaricap) {
    const amount = pozitif(yaricap, 'yaricap');
    try { return new Parca(this.ad, this.sekil.chamfer(amount)); }
    catch (error) { throw new Error(`Pah ${amount} mm '${this.ad}' parçasında uygulanamadı: ${hataMetni(error)}`); }
  }
}

export function kutu({ ad = 'govde', genislik = 80, derinlik = 50, yukseklik = 25 } = {}) {
  return new Parca(ad, primitive('box', [pozitif(genislik, 'genislik'), pozitif(derinlik, 'derinlik'), pozitif(yukseklik, 'yukseklik')], r.makeBaseBox));
}
export function silindir({ ad = 'silindir', cap = 30, yukseklik = 20 } = {}) {
  return new Parca(ad, primitive('cylinder', [pozitif(cap, 'cap') / 2, pozitif(yukseklik, 'yukseklik')], r.makeCylinder));
}
export function birlestir(...girdiler) {
  const ad = typeof girdiler.at(-1) === 'string' ? girdiler.pop() : girdiler[0]?.ad;
  const [target, ...tools] = checkedParts(girdiler, 'birlestir', 2);
  if (!tools.some(part => boundsOverlap(shapeBounds(target.sekil), shapeBounds(part.sekil))) && tools.length === 1) {
    const parts = [target, ...tools];
    const shape = r.makeCompound(parts.map(part => part.sekil.clone()));
    try {
      return groupedPart(ad, shape, parts, 'union', stablePartId(ad), Object.assign({}, ...parts.map(part => part.faceSources)));
    } catch (error) { shape.delete(); throw error; }
  }
  return booleanParts(target, tools, ad, 'union');
}
export function cikar(a, b, ad = a?.ad) {
  return booleanParts(requireParca(a, 'ilk girdi'), [requireParca(b, 'ikinci girdi')], ad, 'cut');
}

function checkedParts(input, label, minimum = 1) {
  if (!Array.isArray(input) || input.length < minimum) throw new Error(`${label} en az ${minimum} Parca ister.`);
  return input.map((part, index) => requireParca(part, `${label}[${index}]`));
}

function boundsOverlap(a, b) {
  return a.min.every((min, axis) => min <= b.max[axis] && b.min[axis] <= a.max[axis]);
}

export function geometriDogrula({ parca } = {}) {
  const part = requireParca(parca);
  const analyzer = new ocKernel.BRepCheck_Analyzer(part.sekil.wrapped, true);
  try {
    const solids = part.sekil.solids;
    const volumeMm3 = r.measureVolume(part.sekil);
    const count = solids.length;
    solids.forEach(solid => solid.delete());
    return { valid: analyzer.IsValid() && count > 0 && volumeMm3 > 0 && Number.isFinite(volumeMm3), solids: count, volumeMm3 };
  } finally { analyzer.delete(); }
}

function requireValid(part) {
  const validation = geometriDogrula({ parca: part });
  if (!validation.valid) throw Object.assign(new Error(`'${part.ad}' geçerli bir CAD katısı değil.`), { diagnosticCode: 'INVALID_GEOMETRY', validation });
  return part;
}

export function compound({ ad = 'Parça grubu', parcalar } = {}) {
  validatePartName(ad);
  const parts = checkedParts(parcalar, 'parcalar');
  const shape = r.makeCompound(parts.map(part => part.sekil.clone()));
  try {
    return groupedPart(ad, shape, parts, 'compound', stablePartId(ad), Object.assign({}, ...parts.map(part => part.faceSources)));
  } catch (error) { shape.delete(); throw error; }
}

export function montaj({ ad = 'Montaj', parcalar } = {}) {
  validatePartName(ad);
  if (!Array.isArray(parcalar) || !parcalar.length) throw new Error('Montaj en az bir parça ister.');
  const mounted = parcalar.map((entry, index) => {
    const { parca, id, renk, malzeme, filament, konum = [0, 0, 0], donus = [0, 0, 0], gorunur = true } = entry ?? {};
    const part = requireParca(parca, `parcalar[${index}]`);
    const position = nokta(konum, 'konum');
    const rotation = nokta(donus, 'donus');
    if (typeof gorunur !== 'boolean') throw new Error('gorunur doğru veya yanlış olmalı.');
    for (const [label, value] of [['id', id], ['malzeme', malzeme], ['filament', filament]]) {
      if (value !== undefined && (typeof value !== 'string' || !value.trim())) throw new Error(`${label} boş olmayan metin olmalı.`);
    }
    if (renk !== undefined && (typeof renk !== 'string' || !/^#[0-9a-f]{6}$/i.test(renk))) throw new Error('renk #RRGGBB biçiminde olmalı.');
    if (part.assemblyBodies || part.colorBodies) {
      if (position.some(Boolean) || rotation.some(Boolean) || id || renk || malzeme || filament || !gorunur) {
        throw new Error('Alt montaj özellikleri ve dönüşümleri içindeki bağımsız parçalarda tanımlanmalı.');
      }
      return { part, bodies: part.assemblyBodies ?? part.colorBodies };
    }
    let shape = part.sekil.clone();
    for (const [axis, angle] of rotation.entries()) if (angle) shape = shape.rotate(angle, [0, 0, 0], 'XYZ'[axis]);
    if (position.some(Boolean)) shape = shape.translate(...position);
    const color = renk?.toUpperCase();
    const placed = new Parca(part.ad, shape, { id: id || part.id });
    Object.assign(placed.nodes[0], { color, material: malzeme, filament, visible: gorunur, position, rotation, sourceId: part.id === placed.id ? null : part.id });
    return { part: placed, bodies: [{ part: placed, color }] };
  });
  const assembly = compound({ ad, parcalar: mounted.map(item => item.part) });
  assembly.nodes.at(-1).type = 'assembly';
  assembly.assemblyBodies = mounted.flatMap(item => item.bodies);
  assembly.recipes = parcalar.map((entry, index) => ({ entry, id: mounted[index].part.id }));
  return assembly;
}

export function montajParcasiDegistir({ hedef, id, parca } = {}) {
  const assembly = requireParca(hedef, 'hedef');
  const replacement = requireParca(parca, 'yeni parça');
  if (!assembly.recipes) throw new Error('Hedef montaj() sonucu olmalı.');
  if (!assembly.recipes.some(entry => entry.id === id)) throw new Error(`Montajda '${id}' kimlikli doğrudan parça bulunamadı.`);
  return montaj({ ad: assembly.ad, parcalar: assembly.recipes.map(recipe => {
    if (recipe.id !== id) return recipe.entry;
    return { ...recipe.entry, id: replacement.assemblyBodies || replacement.colorBodies ? undefined : id, parca: replacement };
  }) });
}

export function topluCikar({ hedef, kesiciler, ad = hedef?.ad } = {}) {
  const target = requireValid(requireParca(hedef, 'hedef'));
  const bounds = shapeBounds(target.sekil);
  const tools = checkedParts(kesiciler, 'kesiciler', 0).filter(part => boundsOverlap(bounds, shapeBounds(part.sekil)));
  if (!tools.length) return target;
  tools.forEach(requireValid);
  return requireValid(booleanParts(target, tools, ad, 'cut'));
}

export function topluBirlestir({ parcalar, ad = parcalar?.[0]?.ad } = {}) {
  const [target, ...tools] = checkedParts(parcalar, 'parcalar').map(requireValid);
  return tools.length ? requireValid(booleanParts(target, tools, ad, 'union')) : target;
}

export function topluKesisim({ hedef, parcalar, ad = hedef?.ad } = {}) {
  const target = requireValid(requireParca(hedef, 'hedef'));
  return checkedParts(parcalar, 'parcalar').map(requireValid).reduce((current, part) => {
    if (!boundsOverlap(shapeBounds(current.sekil), shapeBounds(part.sekil))) {
      throw Object.assign(new Error(`'${current.ad}' ve '${part.ad}' arasında ortak hacim yok.`), { diagnosticCode: 'DISCONNECTED_SOLIDS' });
    }
    return requireValid(booleanParts(current, [part], ad, 'intersection'));
  }, target);
}

export function yuzeyler({ parca } = {}) {
  const part = requireParca(parca);
  return part.sekil.faces.map((face, index) => {
    const center = face.center;
    try { return { index, id: face.hashCode, tur: face.geomType, merkez: center.toTuple(), uv: face.UVBounds }; }
    finally { center.delete(); face.delete(); }
  });
}

function withFace(parca, index, callback) {
  const part = requireParca(parca);
  const faces = part.sekil.faces;
  try {
    if (!Number.isInteger(index) || !faces[index]) throw new Error('Yüzey indeksi yuzeyler() çıktısında bulunamadı.');
    return callback(faces[index]);
  } finally { faces.forEach(face => face.delete()); }
}

function surfaceFrame(face, uv) {
  if (!Array.isArray(uv) || uv.length !== 2 || !uv.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error('UV [u, v] değerleri 0 ile 1 arasında olmalı.');
  }
  const { uMin, uMax, vMin, vMax } = face.UVBounds;
  const u = uMin + uv[0] * (uMax - uMin), v = vMin + uv[1] * (vMax - vMin);
  const surface = new ocKernel.BRepAdaptor_Surface(face.wrapped, true);
  const faceProperties = new ocKernel.BRepGProp_Face(face.wrapped, false);
  const point = new ocKernel.gp_Pnt();
  const vectors = Array.from({ length: 6 }, () => new ocKernel.gp_Vec());
  const [du, dv, duu, dvv, duv, rawNormal] = vectors;
  try {
    surface.D2(u, v, point, du, dv, duu, dvv, duv);
    faceProperties.Normal(u, v, point, rawNormal);
    const position = coordinates(point);
    const vertex = r.makeVertex(position);
    try {
      if (r.measureDistanceBetween(vertex, face) > 1e-5) throw new Error('UV noktası kırpılmış yüzeyin dışında.');
    } finally { vertex.delete(); }
    const normal = unitVector(coordinates(rawNormal), 'Yüzey normali');
    const tangent = unitVector(coordinates(du), 'U teğeti');
    const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
    const firstU = coordinates(du), firstV = coordinates(dv);
    const E = dot(firstU, firstU), F = dot(firstU, firstV), G = dot(firstV, firstV);
    const L = dot(normal, coordinates(duu)), M = dot(normal, coordinates(duv)), N = dot(normal, coordinates(dvv));
    const areaSquared = E * G - F * F;
    if (areaSquared <= 1e-16) throw new Error('UV noktasında yüzey teğetleri tekil.');
    return {
      uv, mutlakUv: [u, v], konum: position, normal, tegetU: tangent, tegetV: crossProduct(normal, tangent),
      egrilik: { gaussMm2: (L * N - M * M) / areaSquared, ortalamaMm: (E * N + G * L - 2 * F * M) / (2 * areaSquared) }
    };
  } finally {
    vectors.forEach(vector => vector.delete());
    point.delete(); faceProperties.delete(); surface.delete();
  }
}

export function yuzeyNoktasi({ parca, yuzey, uv = [0.5, 0.5] } = {}) {
  return withFace(parca, yuzey, face => surfaceFrame(face, uv));
}

export function yuzeyeHizala({ parca, hedef, yuzey, uv, mesafe = 0, ad = parca?.ad } = {}) {
  const input = requireParca(parca);
  const { konum, normal, tegetU } = yuzeyNoktasi({ parca: hedef, yuzey, uv });
  const offset = sonlu(mesafe, 'mesafe');
  const transform = new r.Transformation();
  try {
    const origin = konum.map((value, axis) => value + offset * normal[axis]);
    transform.coordSystemChange({ origin, zDir: normal, xDir: tegetU }, 'reference');
    return new Parca(ad, r.cast(transform.transform(input.sekil.wrapped)));
  } finally { transform.delete(); }
}

export function yuzeyDeseni({ parca, hedef, yuzey, noktalar, mesafe = 0 } = {}) {
  if (!Array.isArray(noktalar) || !noktalar.length) throw new Error('Desen en az bir UV noktası ister.');
  return noktalar.map((uv, index) => yuzeyeHizala({
    parca, hedef, yuzey, uv, mesafe, ad: `${parca?.ad} ${index + 1}`
  }));
}

export function yuzeyKonturu({ parca, yuzey, noktalar } = {}) {
  if (!Array.isArray(noktalar) || noktalar.length < 3) throw new Error('Yüzey konturu en az üç UV noktası ister.');
  return withFace(parca, yuzey, face => {
    noktalar.forEach(uv => surfaceFrame(face, uv));
    const sketcher = new r.FaceSketcher(face);
    sketcher.movePointerTo(noktalar[0]);
    noktalar.slice(1).forEach(point => sketcher.lineTo(point));
    return sketcher.close().wire;
  });
}

export function yuzeyeDetay({ hedef, parca, yuzey, uv, derinlik = 1, etki = 'oyuk' } = {}) {
  const depth = pozitif(derinlik, 'derinlik');
  if (!['oyuk', 'kabartma'].includes(etki)) throw new Error('etki oyuk veya kabartma olmalı.');
  const input = requireParca(parca);
  const { min, max } = shapeBounds(input.sekil);
  if (max[2] - min[2] <= depth) throw new Error('Detay katısı yerel Z yönünde derinlikten daha kalın olmalı.');
  const mesafe = -depth - min[2];
  const detail = yuzeyeHizala({ parca: input, hedef, yuzey, uv, mesafe });
  return etki === 'oyuk' ? topluCikar({ hedef, kesiciler: [detail] }) : topluBirlestir({ parcalar: [hedef, detail] });
}

export function svgLogo(options = {}) {
  return new Parca(options.ad ?? 'SVG logo', svgSolid(options));
}

export async function yazi(options = {}) {
  return new Parca(options.ad ?? options.metin ?? 'Yazı', await textSolid(options));
}

export function duzlemleBol({ parca, eksen = 'Z', mm = 0 } = {}) {
  const input = requireParca(parca);
  const normal = unitVector(yonDegeri(eksen), 'Düzlem normali');
  const position = sonlu(mm, 'mm');
  const plane = new r.Plane(normal.map(value => value * position), null, normal);
  try {
    const lower = input.sekil.cutPlane(plane, 0, 'negative');
    const upper = input.sekil.cutPlane(plane, 0, 'positive');
    if (!lower || !upper) {
      lower?.delete(); upper?.delete();
      throw new Error('Düzlem iki hacimli parça oluşturmadı.');
    }
    return [new Parca(`${input.ad} alt`, lower), new Parca(`${input.ad} üst`, upper)];
  } finally { plane.delete(); }
}

export function daireselDesen({ parca, adet = 2, aci = 360, eksen = 'Z', merkez = [0, 0, 0] } = {}) {
  const input = requireParca(parca);
  if (!Number.isInteger(adet) || adet < 1 || adet > 200) throw new Error('Desen adedi 1–200 arası tam sayı olmalı.');
  const angle = sonlu(aci, 'aci');
  const step = angle / (Math.abs(angle) === 360 ? adet : Math.max(1, adet - 1));
  return Array.from({ length: adet }, (_, index) => new Parca(`${input.ad} ${index + 1}`,
    input.sekil.clone().rotate(step * index, nokta(merkez, 'merkez'), yonDegeri(eksen))));
}

function splineEdge(points, kind, tolerance = 0.001) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 200) throw new Error('Yol 2–200 kontrol noktası ister.');
  const parsed = points.map((point, index) => nokta(point, `yol[${index}]`));
  if (kind === 'bezier' && parsed.length <= 26) return r.makeBezierCurve(parsed);
  if (kind === 'bspline') return r.makeBSplineApproximation(parsed, { tolerance: pozitif(tolerance, 'tolerans') });
  throw new Error('Eğri bspline veya en fazla 26 kontrollü bezier olmalı.');
}
function planeOnCurve(edge, t) {
  const point = edge.pointAt(t);
  const direction = edge.tangentAt(t);
  try { return new r.Plane(point.toTuple(), null, direction.toTuple()); }
  finally { point.delete(); direction.delete(); }
}

export function egriDeseni({ parca, yol, adet = 2, egri = 'bspline' } = {}) {
  const input = requireParca(parca);
  if (!Number.isInteger(adet) || adet < 2 || adet > 200) throw new Error('Eğri deseni adedi 2–200 arası olmalı.');
  const edge = splineEdge(yol, egri);
  try {
    return Array.from({ length: adet }, (_, index) => {
      const plane = planeOnCurve(edge, index / (adet - 1));
      const transform = new r.Transformation();
      try {
        transform.coordSystemChange({ origin: plane.origin, zDir: plane.zDir, xDir: plane.xDir }, 'reference');
        return new Parca(`${input.ad} ${index + 1}`, r.cast(transform.transform(input.sekil.wrapped)));
      } finally { transform.delete(); plane.delete(); }
    });
  } finally { edge.delete(); }
}

export function degiskenSupur({ ad = 'Değişken kesitli süpürme', yol, kesitler, egri = 'bspline', kilavuz, tolerans = 0.001 } = {}) {
  if (!Array.isArray(kesitler) || kesitler.length < 2 || kesitler[0].t !== 0 || kesitler.at(-1).t !== 1 ||
      kesitler.some(({ t }, index) => !Number.isFinite(t) || (index > 0 && t <= kesitler[index - 1].t))) {
    throw new Error('Kesit t değerleri 0’dan 1’e kesin artan sırada olmalı.');
  }
  const edge = splineEdge(yol, egri, tolerans);
  const spine = r.assembleWire([edge.clone()]);
  const builder = new ocKernel.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  const sketches = [];
  let guide;
  try {
    if (kilavuz) {
      guide = r.assembleWire([splineEdge(kilavuz, egri, tolerans)]);
      builder.SetMode(guide.wrapped, true, ocKernel.BRepFill_TypeOfContact.BRepFill_NoContact);
    }
    builder.SetTolerance(pozitif(tolerans, 'tolerans'));
    for (const [index, { t, profil }] of kesitler.entries()) {
      if (!Array.isArray(profil) || profil.length < 3 || profil.some(point =>
        !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) throw new Error(`kesitler[${index}].profil kapalı [u,v] noktaları ister.`);
      if (Math.abs(signedContourArea(profil, `kesitler[${index}]`)) < 1e-8) throw new Error('Süpürme kesitinin alanı sıfır.');
      const plane = planeOnCurve(edge, t);
      const sketcher = new r.Sketcher(plane);
      try {
        sketcher.movePointerTo(profil[0]);
        profil.slice(1).forEach(point => sketcher.lineTo(point));
        const sketch = sketcher.close();
        sketches.push(sketch);
        builder.Add(sketch.wire.wrapped, false, true);
      } finally { sketcher.delete(); plane.delete(); }
    }
    builder.Build();
    if (!builder.IsDone() || !builder.MakeSolid()) throw new Error(`OpenCascade süpürme sonucu kapalı katı değil (${String(builder.GetStatus())}).`);
    return requireValid(new Parca(ad, r.cast(builder.Shape())));
  } finally {
    builder.delete(); guide?.delete(); spine.delete(); edge.delete();
    sketches.forEach(sketch => sketch.delete());
  }
}

export function geometriProjeksiyonu({ parca, duzlem = 'XY' } = {}) {
  return r.drawProjection(requireParca(parca).sekil, duzlem);
}

export function kenarIsle({ parca, indeksler, mm, islem = 'fillet' } = {}) {
  const input = requireParca(parca);
  if (!['fillet', 'chamfer'].includes(islem)) throw new Error('islem fillet veya chamfer olmalı.');
  if (!Array.isArray(indeksler) || !indeksler.length) throw new Error('En az bir kenar indeksi belirtin.');
  const edges = input.sekil.edges;
  try {
    if (indeksler.some(index => !Number.isInteger(index) || !edges[index])) throw new Error('Kenar indeksi bulunamadı.');
    const radius = pozitif(mm, 'mm');
    const result = input.sekil[islem](radius, finder => finder.inList(indeksler.map(index => edges[index].clone())));
    return requireValid(new Parca(input.ad, result));
  } finally { edges.forEach(edge => edge.delete()); }
}

export function kabuk({ parca, yuzey, kalinlik = 2 } = {}) {
  const input = requireParca(parca);
  return withFace(input, yuzey, face => {
    const solid = input.sekil.shell(pozitif(kalinlik, 'kalinlik'), finder => finder.inList([face.clone()]));
    return requireValid(new Parca(input.ad, solid));
  });
}

export function gecmeBaglantisi({ cap = 5, boy = 6, tolerans = 0.2 } = {}) {
  const clearance = sonlu(tolerans, 'tolerans');
  if (clearance < 0) throw new Error('Geçme toleransı negatif olamaz.');
  return {
    pim: silindir({ ad: 'Geçme pimi', cap, yukseklik: boy }),
    yuva: silindir({ ad: 'Yuva kesicisi', cap: cap + 2 * clearance, yukseklik: boy + clearance })
  };
}

export function hacmeBol({ parca, boyutlar = [220, 220, 220] } = {}) {
  const input = requireParca(parca);
  const limits = nokta(boyutlar, 'boyutlar');
  if (limits.some(value => value <= 0)) throw new Error('Baskı hacmi boyutları sıfırdan büyük olmalı.');
  const pieces = limits.reduce((parts, limit, axis) => parts.flatMap(part => {
    const bounds = shapeBounds(part.sekil);
    const extent = bounds.max[axis] - bounds.min[axis];
    const divisions = Math.ceil((extent - 1e-6) / limit);
    if (divisions < 2) return [part];
    if (divisions > 64) throw new Error('Bir eksende 64 parçadan fazla bölme gerekiyor.');
    const outputs = [];
    let remainder = part;
    for (let index = 1; index < divisions; index++) {
      const mm = bounds.min[axis] + extent * index / divisions;
      const [lower, upper] = duzlemleBol({ parca: remainder, eksen: 'XYZ'[axis], mm });
      if (remainder !== part) remainder.sekil.delete();
      outputs.push(lower);
      remainder = upper;
    }
    return [...outputs, remainder];
  }), [input]);
  return pieces;
}

export function renkliMontaj({ ad = 'Renkli montaj', parcalar } = {}) {
  if (typeof ad !== 'string' || !ad.trim()) throw new Error('Renkli montaj adı boş olamaz.');
  if (!Array.isArray(parcalar) || parcalar.length < 2) throw new Error('Renkli montaj en az iki parça ister.');
  const bodies = parcalar.map(({ parca, renk } = {}) => {
    const part = requireParca(parca, 'Renkli montaj girdisi');
    if (part.colorBodies) throw new Error('Renkli montajları iç içe eklemek yerine parçaları tek listede verin.');
    if (typeof renk !== 'string' || !/^#[0-9a-f]{6}$/i.test(renk)) throw new Error(`'${part.ad}' için renk #RRGGBB biçiminde olmalı.`);
    return { part, color: renk.toUpperCase(), bounds: shapeBounds(part.sekil) };
  });
  if (new Set(bodies.map(body => body.color)).size < 2) throw new Error('Renkli montaj en az iki farklı renk ister.');
  const ids = bodies.flatMap(({ part }) => part.nodes.map(node => node.id));
  if (new Set(ids).size !== ids.length) throw new Error('Aynı parçayı renkli montaja iki kez ekleyemezsiniz.');

  for (const [index, a] of bodies.entries()) {
    for (const b of bodies.slice(index + 1)) {
      if (a.bounds.min.some((min, axis) => min >= b.bounds.max[axis] || b.bounds.min[axis] >= a.bounds.max[axis])) continue;
      const overlap = a.part.sekil.intersect(b.part.sekil);
      try {
        if (overlap.solids.length && r.measureVolume(overlap) > 1e-8) {
          throw new Error(`'${a.part.ad}' ve '${b.part.ad}' katıları aynı hacmi kaplıyor. Parçaları ayırın veya birinden diğerini çıkarın.`);
        }
      } finally { overlap.delete(); }
    }
  }

  const shape = bodies.reduce((combined, { part }) => {
    if (!combined) return part.sekil.clone();
    try { return combined.fuse(part.sekil); }
    finally { combined.delete(); }
  }, null);
  const assembly = new Parca(ad, shape);
  assembly.nodes[0].type = 'assembly';
  for (const { part, color } of bodies) {
    assembly.nodes.push(...part.nodes.map(node => node.id === part.rootId
      ? { ...node, groupId: assembly.id, color }
      : node));
  }
  assembly.colorBodies = bodies;
  return assembly;
}

export function daireselLoft({ ad = 'loft', kesitler = [], duz = false } = {}) {
  if (!Array.isArray(kesitler) || kesitler.length < 2) throw new Error('Dairesel loft en az iki kesit ister.');
  const parsed = kesitler.map((section, index) => {
    const z = sonlu(section?.z, `kesitler[${index}].z`);
    const yaricap = pozitif(section?.yaricap, `kesitler[${index}].yaricap`);
    const merkez = section?.merkez === undefined ? [0, 0] : section.merkez;
    if (!Array.isArray(merkez) || merkez.length !== 2) throw new Error(`kesitler[${index}].merkez [x, y] olmalı.`);
    const xy = merkez.map((value, axis) => sonlu(value, `kesitler[${index}].merkez[${axis}]`));
    return { z, yaricap, merkez: xy };
  });
  if (new Set(parsed.map(section => section.z)).size !== parsed.length) throw new Error('Loft kesitlerinin z seviyeleri benzersiz olmalı.');
  if (parsed.some((section, index) => index > 0 && section.z <= parsed[index - 1].z)) throw new Error('Loft kesitleri artan z sırasıyla verilmelidir.');
  const sketches = parsed.map(section => r.sketchCircle(section.yaricap, { plane: 'XY', origin: [...section.merkez, section.z] }));
  try { return new Parca(ad, r.loft(sketches.map(sketch => sketch.wire), { ruled: Boolean(duz) })); }
  catch (error) { throw new Error(`Dairesel loft üretilemedi (${parsed.length} kesit): ${hataMetni(error)}`); }
  finally { sketches.forEach(sketch => sketch.delete()); }
}
export function profilLoft({ ad = 'profil_loft', kesitler = [], duz = false } = {}) {
  if (!Array.isArray(kesitler) || kesitler.length < 2 || kesitler.length > 100) throw new Error('profilLoft en az 2, en fazla 100 kesit ister.');
  const parsed = kesitler.map((section, sectionIndex) => {
    const z = sonlu(section?.z, `kesitler[${sectionIndex}].z`);
    if (!Array.isArray(section?.noktalar) || section.noktalar.length < 3 || section.noktalar.length > 100) throw new Error(`kesitler[${sectionIndex}].noktalar en az 3, en fazla 100 [x, y] noktası ister.`);
    const points = section.noktalar.map((point, pointIndex) => {
      if (!Array.isArray(point) || point.length !== 2) throw new Error(`kesitler[${sectionIndex}].noktalar[${pointIndex}] [x, y] biçiminde olmalı.`);
      return point.map((value, axis) => sonlu(value, `kesitler[${sectionIndex}].noktalar[${pointIndex}][${axis}]`));
    });
    if (points.length > 3 && Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) < 1e-8) points.pop();
    if (points.length < 3) throw new Error(`kesitler[${sectionIndex}] kapanınca en az 3 köşe kalmalı.`);
    const twiceArea = signedContourArea(points, `kesitler[${sectionIndex}]`);
    if (Math.abs(twiceArea) < 1e-8) throw new Error(`kesitler[${sectionIndex}] alanı sıfır olamaz.`);
    return { z, points, direction: Math.sign(twiceArea) };
  });
  if (new Set(parsed.map(section => section.z)).size !== parsed.length || parsed.some((section, index) => index > 0 && section.z <= parsed[index - 1].z)) throw new Error('Profil loft kesitleri benzersiz ve artan z sırasıyla verilmelidir.');
  if (new Set(parsed.map(section => section.points.length)).size !== 1) throw new Error('Profil loft kesitlerinde aynı sayıda karşılıklı köşe olmalı.');
  if (new Set(parsed.map(section => section.direction)).size !== 1) throw new Error('Profil loft kesitlerinin saat yönü aynı olmalı.');
  const sketches = parsed.map(section => {
    const sketcher = new r.Sketcher('XY', section.z);
    sketcher.movePointerTo(section.points[0]);
    for (const point of section.points.slice(1)) sketcher.lineTo(point);
    return sketcher.close();
  });
  try { return new Parca(ad, r.loft(sketches.map(sketch => sketch.wire), { ruled: Boolean(duz) })); }
  catch (error) { throw new Error(`Profil loft üretilemedi (${parsed.length} kesit): ${hataMetni(error)}`); }
  finally { sketches.forEach(sketch => sketch.delete()); }
}
export function profilDondur({ ad = 'donel_profil', noktalar = [], aci = 360 } = {}) {
  if (!Array.isArray(noktalar) || noktalar.length < 3) throw new Error('Döner profil en az üç [yaricap, z] noktası ister.');
  const points = noktalar.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) throw new Error(`noktalar[${index}] [yaricap, z] biçiminde olmalı.`);
    const radius = sonlu(point[0], `noktalar[${index}].yaricap`);
    if (radius < 0) throw new Error(`noktalar[${index}].yaricap negatif olamaz.`);
    return [radius, sonlu(point[1], `noktalar[${index}].z`)];
  });
  const angle = sonlu(aci, 'aci');
  if (angle !== 360) throw new Error('Bu API yalnız kapalı CAD katısı üretmek için 360° döndürmeyi destekler.');
  const sketcher = new r.Sketcher('XZ');
  sketcher.movePointerTo(points[0]);
  for (const point of points.slice(1)) sketcher.lineTo(point);
  const sketch = sketcher.close();
  try { return new Parca(ad, sketch.revolve([0, 0, 1], { origin: [0, 0, 0], angle })); }
  catch (error) { throw new Error(`Döner profil üretilemedi (${angle}°): ${hataMetni(error)}`); }
}
export function profilSupur({ ad = 'supurulen_profil', profil = [], yol = [], frenet = false, gecis = 'transformed', egri = 'cizgi', tolerans = 0.001 } = {}) {
  if (!Array.isArray(profil) || profil.length < 3 || profil.length > 100) throw new Error('profil en az 3, en fazla 100 [u, v] noktası ister.');
  if (!Array.isArray(yol) || yol.length < 2 || yol.length > 200) throw new Error('yol en az 2, en fazla 200 [x, y, z] noktası ister.');
  if (!['right', 'transformed', 'round'].includes(gecis)) throw new Error('gecis right, transformed veya round olmalı.');
  if (!['cizgi', 'bezier', 'bspline'].includes(egri)) throw new Error('egri cizgi, bezier veya bspline olmalı.');
  if (egri === 'bezier' && yol.length > 26) throw new Error('Bézier yolu en fazla 26 kontrol noktası ister.');
  const section = profil.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) throw new Error(`profil[${index}] [u, v] biçiminde olmalı.`);
    return point.map((value, axis) => sonlu(value, `profil[${index}][${axis}]`));
  });
  const path = yol.map((point, index) => nokta(point, `yol[${index}]`));
  if (Math.hypot(...section[0].map((value, axis) => value - section.at(-1)[axis])) < 1e-8) section.pop();
  if (section.length < 3) throw new Error('profil kapandıktan sonra en az 3 farklı nokta kalmalı.');
  const twiceArea = signedContourArea(section, 'Süpürme profili');
  if (Math.abs(twiceArea) < 1e-8) throw new Error('profil alanı sıfır olamaz; kesit noktalarını kontrol edin.');
  for (let index = 1; index < path.length; index++) {
    if (Math.hypot(...path[index].map((value, axis) => value - path[index - 1][axis])) < 1e-8) throw new Error(`yol[${index}] önceki noktayla aynı; sıfır uzunluklu segment süpürülemez.`);
  }
  const edges = egri === 'cizgi' ? path.slice(0, -1).map((point, index) => r.makeLine(point, path[index + 1]))
    : [egri === 'bezier' ? r.makeBezierCurve(path) : r.makeBSplineApproximation(path, { tolerance: pozitif(tolerans, 'tolerans') })];
  const start = edges[0].startPoint;
  const tangent = edges[0].tangentAt(0);
  const normal = unitVector(tangent.toTuple(), 'Yol teğeti');
  const seed = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const projection = seed.reduce((sum, value, axis) => sum + value * normal[axis], 0);
  const xDirection = seed.map((value, axis) => value - projection * normal[axis]);
  const xLength = Math.hypot(...xDirection);
  for (let axis = 0; axis < 3; axis++) xDirection[axis] /= xLength;
  const plane = new r.Plane(start.toTuple(), xDirection, normal);
  start.delete(); tangent.delete();
  const sketcher = new r.Sketcher(plane);
  let sketch, spine;
  try {
    sketcher.movePointerTo(section[0]);
    for (const point of section.slice(1)) sketcher.lineTo(point);
    sketch = sketcher.close();
    spine = r.assembleWire(edges);
    return new Parca(ad, r.genericSweep(sketch.wire, spine, { frenet: Boolean(frenet), transitionMode: gecis }));
  } catch (error) { throw new Error(`Profil süpürme '${ad}' uygulanamadı: ${hataMetni(error)}`); }
  finally { sketch?.delete(); sketcher.delete(); spine?.delete(); plane.delete(); }
}
export function dogrusalDesen({ parca, adet = 2, aralik = [10, 0, 0], ad = `${parca?.ad || 'parca'}_desen` } = {}) {
  if (!(parca instanceof Parca)) throw new Error('parca bir CAD modeli olmalı.');
  if (!Number.isInteger(adet) || adet < 1 || adet > 100) throw new Error('desen adet değeri 1–100 arasında bir tam sayı olmalı.');
  const delta = nokta(aralik, 'aralik');
  const copies = Array.from({ length: adet }, (_, index) => parca.sekil.clone().translate(...delta.map(value => value * index)));
  return new Parca(ad, r.makeCompound(copies));
}
