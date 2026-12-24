const rim = cikar(silindir({ ad: 'İris halkası', cap: 74, yukseklik: 4 }),
  silindir({ cap: 62, yukseklik: 6 }).tasi(0, 0, -1));
const parts = [{ parca: rim, id: 'halka', renk: '#263F56' }];
for (let i = 0; i < 8; i++) {
  parts.push({
    id: `yaprak-${i + 1}`, renk: '#BBCAD0',
    parca: svgLogo({
      ad: `Yaprak ${i + 1}`, kalinlik: 0.8,
      yollar: ['M7 0 C12 -18 22 -28 30 -25 C35 -17 27 -3 7 0 Z']
    }),
    donus: [0, 0, 45 * i], konum: [0, 0, 4.3 + i]
  });
}
return montaj({ ad: 'Sekiz yapraklı iris maketi', parcalar: parts });
