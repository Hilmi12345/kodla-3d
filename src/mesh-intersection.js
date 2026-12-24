import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const triangleLimit = 150_000;
const pairLimit = 2_000_000;

function shareVertex(a, b) {
  return [a.a, a.b, a.c].some(vertex => vertex.equals(b.a) || vertex.equals(b.b) || vertex.equals(b.c));
}

export function findMeshIntersections(stl, triangleCount) {
  const report = { method: 'bvh-nonadjacent-triangles', status: 'none-detected', testedPairs: 0, examples: [] };
  if (triangleCount > triangleLimit) return { ...report, status: 'skipped-budget' };
  const positions = new Float32Array(triangleCount * 9);
  for (let index = 0; index < triangleCount; index++) {
    const offset = 84 + index * 50 + 12;
    for (let component = 0; component < 9; component++) positions[index * 9 + component] = stl.readFloatLE(offset + component * 4);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  try {
    const bvh = new MeshBVH(geometry, { indirect: true });
    bvh.bvhcast(bvh, new Matrix4(), {
      intersectsTriangles(a, b, first, second) {
        if (first >= second) return false;
        if (++report.testedPairs > pairLimit) {
          if (!report.examples.length) report.status = 'partial-budget';
          return true;
        }
        if (!shareVertex(a, b) && a.intersectsTriangle(b, null, true)) {
          report.status = 'intersections-detected';
          report.examples.push([first, second]);
        }
        return report.examples.length >= 12;
      }
    });
    return report;
  } finally { geometry.dispose(); }
}
