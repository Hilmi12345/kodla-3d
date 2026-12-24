// 18 modül × 9 pencere. Cephe yarıçapı yükseklikle değişir.
const floors = [];
for (let floor = 0; floor < 18; floor++) {
  const radius = 28 - 6 * Math.sin(Math.PI * floor / 17);
  const nextRadius = 28 - 6 * Math.sin(Math.PI * (floor + 1) / 17);
  const name = `Kat ${floor + 1}`;
  const shell = daireselLoft({
    ad: name, duz: true, kesitler: [{ z: 0, yaricap: radius }, { z: 9.8, yaricap: nextRadius }]
  });
  const openings = [silindir({ ad: 'Merkez boşluğu', cap: 2 * (Math.min(radius, nextRadius) - 3), yukseklik: 12 }).tasi(0, 0, -1)];
  for (let window = 0; window < 9; window++) {
    const opening = kutu({ ad: `Pencere ${floor + 1}-${window + 1}`, genislik: 10, derinlik: 7, yukseklik: 5 });
    openings.push(opening.tasi((radius + nextRadius) / 2 - 1, 0, 2.4).dondur(window * 40));
  }
  floors.push(topluCikar({ hedef: shell, kesiciler: openings }).tasi(0, 0, floor * 10));
}
return compound({ ad: '18 katlı kavisli kule · 162 pencere', parcalar: floors });
