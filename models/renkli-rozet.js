const taban = silindir({ ad: 'Taban', cap: 38, yukseklik: 2 });
const orta = silindir({ ad: 'Orta kat', cap: 30, yukseklik: 1.2 }).tasi(0, 0, 2);
const isaret = kutu({ ad: 'İşaret', genislik: 14, derinlik: 7, yukseklik: 0.8 }).tasi(0, 0, 3.2);

return renkliMontaj({
  ad: 'Üç renkli rozet',
  parcalar: [
    { parca: taban, renk: '#203F66' },
    { parca: orta, renk: '#F3B33D' },
    { parca: isaret, renk: '#F5EEE2' }
  ]
});
