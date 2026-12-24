import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

export async function exportCadGlb(name, bodies, bodyMeshes) {
  const group = new Group();
  group.name = name;
  group.scale.setScalar(0.001);
  for (const [index, { part, color }] of bodies.entries()) {
    const source = bodyMeshes[index];
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(source.vertices), 3));
    geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(source.normals), 3));
    geometry.setIndex(new BufferAttribute(Uint32Array.from(source.triangles), 1));
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: color ?? '#B7C997' }));
    mesh.name = part.ad;
    const details = part.nodes.find(node => node.id === part.rootId);
    mesh.userData = { partId: part.rootId, material: details?.material, filament: details?.filament };
    group.add(mesh);
  }
  // GLTFExporter uses FileReader to read its generated Blob. This shim is local to the worker.
  const prior = globalThis.FileReader;
  globalThis.FileReader ??= class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer();
      this.onloadend?.();
    }
  };
  try {
    return new Uint8Array(await new GLTFExporter().parseAsync(group, { binary: true }));
  } finally {
    if (prior === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = prior;
    for (const mesh of group.children) { mesh.geometry.dispose(); mesh.material.dispose(); }
  }
}
