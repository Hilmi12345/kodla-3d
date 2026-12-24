const casing = profilDondur({
  ad: 'Dış gövde',
  noktalar: [[22, 0], [28, 0], [32, 12], [29, 37], [19, 49], [16, 49], [25, 36], [27, 12]]
});
const hub = silindir({ ad: 'Fan merkezi', cap: 15, yukseklik: 16 }).tasi(0, 0, 5);
const parts = [{ parca: casing, id: 'kasa', renk: '#73818F' }, { parca: hub, id: 'fan', renk: '#3F5362' }];
for (let i = 0; i < 10; i++) {
  const vane = svgLogo({ ad: `Kanat ${i + 1}`, kalinlik: 1.4, yollar: ['M8 0 Q13 -8 24 -6 L24 -3 Q17 0 8 2 Z'] });
  parts.push({ parca: vane, id: `kanat-${i + 1}`, renk: '#BFC9C9', konum: [0, 0, 8], donus: [0, 0, 36 * i] });
}
return montaj({ ad: 'Çok parçalı jet motoru maketi', parcalar: parts });
