// KAFI TOWER V2.2 — hızlı montaj
// Kodla3D - CAD modu
// Birim: mm

const AYAR = {
  katlar: true,
  dikeyCephe: true,
  giris: true,
  helipad: true,
  antenler: true,
  renkli: true,

  katSayisi: 18,
  katKalinligi: 1.8,
  katCikintisi: 3.5,
  cepheKalinligi: 2.4
};

const RENK = {
  govde: "#301B50",
  iskelet: "#B49AE8",
  platform: "#21172F",
  detay: "#F4F0FF"
};

const ana = [];
const detay = [];

// GEOMETRI YARDIMCILARI

function kesit(z,x,y,w,d,k=5){
  return {
    z,
    noktalar:[
      [x-w/2+k,y-d/2],
      [x+w/2-k,y-d/2],
      [x+w/2,y-d/2+k],
      [x+w/2,y+d/2-k],
      [x+w/2-k,y+d/2],
      [x-w/2+k,y+d/2],
      [x-w/2,y+d/2-k],
      [x-w/2,y-d/2+k]
    ]
  };
}

const P = [
  [10,-12,112,94],
  [45,-15,94,80],
  [90,-19,76,68],
  [140,-22,68,62],
  [175,-18,78,68],
  [205,-8,102,82],
  [230,-4,110,86],
  [240,-12,94,76]
];

function profil(z){
  for(let i=0;i<P.length-1;i++){
    const a=P[i];
    const b=P[i+1];

    if(z>=a[0] && z<=b[0]){
      const t=(z-a[0])/(b[0]-a[0]);

      return {
        x:a[1]+(b[1]-a[1])*t,
        w:a[2]+(b[2]-a[2])*t,
        d:a[3]+(b[3]-a[3])*t
      };
    }
  }
  return {x:-12,w:94,d:76};
}

// 01 - ANA PLATFORM

const taban=kutu({
  ad:"Ana platform",
  genislik:180,
  derinlik:150,
  yukseklik:6
}).pah(2);

ana.push(
  kutu({
    ad:"Ust platform",
    genislik:166,
    derinlik:136,
    yukseklik:5
  }).tasi(0,0,6)
);

// 02 - V1 ANA GÖVDE

ana.push(
  profilLoft({
    ad:"Kafi ana kule",
    duz:false,
    kesitler:P.map(
      ([z,x,w,d])=>kesit(z,x,0,w,d)
    )
  })
);

// 03 - ASIMETRIK UST KAT

ana.push(
  profilLoft({
    ad:"Asimetrik ust kat",
    duz:false,
    kesitler:[
      kesit(174,-5,0,76,66),
      kesit(191,10,0,100,76),
      kesit(207,22,0,132,84),
      kesit(221,22,0,132,84)
    ]
  })
);

// 04 - UST TERAS

detay.push(
  profilLoft({
    ad:"Ust teras",
    duz:true,
    kesitler:[
      kesit(219,22,0,136,88),
      kesit(224,22,0,138,90)
    ]
  })
);

// 05 - V1 KAVISLI ISKELET

for(const yon of [-1,1]){
  detay.push(
    profilSupur({
      ad:"Ana mimari iskelet "+yon,
      profil:[
        [-6,-5],[6,-5],
        [6,5],[-6,5]
      ],
      yol:[
        [-65,yon*42,10],
        [-47,yon*39,48],
        [-36,yon*34,90],
        [-28,yon*31,135],
        [-10,yon*34,178],
        [20,yon*41,205],
        [80,yon*41,219]
      ],
      gecis:"round"
    })
  );
}

// 06 - YAN BALKON

ana.push(
  profilLoft({
    ad:"Yan balkon",
    duz:true,
    kesitler:[
      kesit(76,-39,0,60,48),
      kesit(88,-52,0,72,56),
      kesit(94,-52,0,72,56)
    ]
  })
);

// 07 - YATAY KAT SERITLERI

if(AYAR.katlar){

  const aralik=150/AYAR.katSayisi;

  for(let i=0;i<AYAR.katSayisi;i++){

    const z=20+i*aralik;
    const a=profil(z);
    const b=profil(z+AYAR.katKalinligi);
    const c=AYAR.katCikintisi*2;

    detay.push(
      profilLoft({
        ad:"Kat cercevesi "+(i+1),
        duz:true,
        kesitler:[
          kesit(z,a.x,0,a.w+c,a.d+c),
          kesit(
            z+AYAR.katKalinligi,
            b.x,0,b.w+c,b.d+c
          )
        ]
      })
    );
  }
}

// 08 - DIKEY CEPHE PROFILLERI

if(AYAR.dikeyCephe){

  const seviyeler=[
    20,45,90,140,170
  ];

  for(const yon of [-1,1]){

    for(const oran of [-0.28,0,0.28]){

      const yol=seviyeler.map(z=>{

        const p=profil(z);

        return [
          p.x+p.w*oran,
          yon*(p.d/2-1),
          z
        ];

      });

      detay.push(
        profilSupur({
          ad:"Dikey cephe profili",
          profil:[
            [-1.2,-2],
            [1.2,-2],
            [1.2,2],
            [-1.2,2]
          ],
          yol,
          gecis:"round"
        })
      );
    }
  }
}

// 09 - ANA GIRIS

if(AYAR.giris){

  for(const x of [-35,11]){
    detay.push(
      kutu({
        ad:"Giris sutunu",
        genislik:6,
        derinlik:10,
        yukseklik:21
      }).tasi(x,-45,10)
    );
  }

  detay.push(
    kutu({
      ad:"Giris sacagi",
      genislik:52,
      derinlik:12,
      yukseklik:4
    }).tasi(-12,-45,29)
  );
}

// 10 - HELIKOPTER PISTI

if(AYAR.helipad){

  detay.push(
    silindir({
      ad:"Helikopter pisti",
      cap:40,
      yukseklik:3
    }).tasi(64,0,224)
  );
}

// 11 - ANTENLER

if(AYAR.antenler){

  const antenler=[
    [-28,0,60,4],
    [-44,12,43,3],
    [-12,12,35,3],
    [-30,-18,28,3]
  ];

  for(const [x,y,h,d] of antenler){
    ana.push(
      silindir({
        ad:"Anten",
        cap:d,
        yukseklik:h+1
      }).tasi(x,y,239)
    );
  }
}

// 12 - MONTAJ VE RENK

return montaj({
  ad: "KAFI TOWER V2.2 · hızlı montaj",
  parcalar: [
    {parca: taban, renk: AYAR.renkli ? RENK.platform : undefined},
    ...ana.map(parca => ({parca, renk: AYAR.renkli ? RENK.govde : undefined})),
    ...detay.map(parca => ({parca, renk: AYAR.renkli ? RENK.iskelet : undefined}))
  ]
});