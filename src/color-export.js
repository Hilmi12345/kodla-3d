import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js';

const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const escapeAttribute = value => String(value)
  .replace(/[\u0000-\u001F\uFFFE\uFFFF]/g, ' ')
  .replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]);

function stlToMeshXml(stl) {
  const vertices = new Map();
  const vertexXml = [];
  const triangleXml = [];
  const axes = ['x', 'y', 'z'];
  for (let offset = 84; offset < stl.length; offset += 50) {
    const indices = [0, 1, 2].map(corner => {
      const coordinates = axes.map((_, axis) => stl.readFloatLE(offset + 12 + corner * 12 + axis * 4));
      const key = coordinates.join(',');
      if (!vertices.has(key)) {
        vertices.set(key, vertices.size);
        vertexXml.push(`<vertex ${axes.map((axis, index) => `${axis}="${coordinates[index]}"`).join(' ')}/>`);
      }
      return vertices.get(key);
    });
    triangleXml.push(`<triangle v1="${indices[0]}" v2="${indices[1]}" v3="${indices[2]}"/>`);
  }
  return `<mesh><vertices>${vertexXml.join('')}</vertices><triangles>${triangleXml.join('')}</triangles></mesh>`;
}

export function createColor3mf(name, bodies) {
  const colors = [...new Set(bodies.map(body => body.color))];
  const materials = colors.map((color, index) => `<base name="Renk ${index + 1}" displaycolor="${color}"/>`);
  const objects = bodies.map((body, index) => `<object id="${index + 2}" type="model" pid="1" pindex="${colors.indexOf(body.color)}" name="${escapeAttribute(body.name)}">${stlToMeshXml(body.stl)}</object>`);
  const assemblyId = bodies.length + 2;
  const components = bodies.map((_, index) => `<component objectid="${index + 2}"/>`);
  const model = `${xmlHeader}
<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter" xml:lang="tr">
  <resources>
    <basematerials id="1">${materials.join('')}</basematerials>
    ${objects.join('\n')}
    <object id="${assemblyId}" type="model" name="${escapeAttribute(name)}"><components>${components.join('')}</components></object>
  </resources>
  <build><item objectid="${assemblyId}"/></build>
</model>`;
  return zipSync({
    '[Content_Types].xml': strToU8(`${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    '_rels/.rels': strToU8(`${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel0" Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    '3D/3dmodel.model': strToU8(model)
  });
}
