const base = silindir({ ad: 'Takvim tabanı', cap: 66, yukseklik: 5 });
const dial = silindir({ ad: 'Döner kadran', cap: 56, yukseklik: 3 });
const pointer = svgLogo({ ad: 'Gösterge', yollar: ['M0 -9 L5 7 L-5 7 Z'], kalinlik: 1 });
const rotor = montaj({
  ad: 'Kadran takımı',
  parcalar: [
    { parca: dial, id: 'kadran', konum: [0, 0, 5.3], renk: '#ECE3D2' },
    { parca: pointer, id: 'gosterge', konum: [0, 0, 8.6], renk: '#BD5839', donus: [0, 0, parameters.aci ?? 35] }
  ]
});
return montaj({ ad: 'Döner takvim maketi', parcalar: [{ parca: base, id: 'taban', renk: '#364C59' }, { parca: rotor }] });
