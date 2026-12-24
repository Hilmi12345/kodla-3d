const folded = parameters.kapali ?? false;
const base = kutu({ ad: 'Masa tabanı', genislik: 108, derinlik: 64, yukseklik: 6 }).pah(1);
const support = kutu({ ad: 'Kaldırılabilir panel', genislik: 86, derinlik: 44, yukseklik: 4 }).pah(0.8);
const tray = kutu({ ad: 'Kablo haznesi', genislik: 80, derinlik: 32, yukseklik: 10 }).icini_bosalt(1.8);
return montaj({
  ad: 'Modüler masa istasyonu',
  parcalar: [
    { parca: base, id: 'taban', renk: '#3F5553', malzeme: 'PETG' },
    { parca: support, id: 'panel', renk: '#B6C79D', konum: [0, 18, folded ? 6.4 : 27], donus: [folded ? 0 : 70, 0, 0] },
    { parca: tray, id: 'hazne', renk: '#D9BB92', konum: [0, -48, 0] }
  ]
});
