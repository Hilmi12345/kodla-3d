
 // DREAME RAMPA V5 - KODLA 3D / CAD
 // SOL_PARCA = true  => Sol modul
 // SOL_PARCA = false => Sag modul
 // Tum olculer milimetre.

const SOL_PARCA = true;

const EN = 195;
const BOY = 200;
const YUKSEKLIK = 50;
const BASAMAK = 8;
const KADEME = BOY / BASAMAK;
const KABUK = 1.8;
const KABURGA = 2.6;
const RIB_X = [2, 33, 65, 97, 129, 161, 192];

function prizma(ad, en, boy, yuk, x, y, z) {
  return kutu({
    ad,
    genislik: en,
    derinlik: boy,
    yukseklik: yuk
  }).tasi(x, y, z);
}

// 1. UST YUZEY VE TASIYICI KABURGALAR
const parcalar = [];

for (let i = 0; i < KADEME; i++) {
  const zUst = (i + 1) * YUKSEKLIK / KADEME;
  const y = i * BASAMAK + BASAMAK / 2;

  parcalar.push(prizma(
    `ust_${i}`,
    EN, BASAMAK, KABUK,
    0, y, zUst - KABUK / 2
  ));

  for (let j = 0; j < RIB_X.length; j++) {
    const yuk = zUst - KABUK;
    if (yuk <= 0) continue;

    parcalar.push(prizma(
      `kaburga_${i}_${j}`,
      KABURGA, BASAMAK, yuk,
      RIB_X[j], y, yuk / 2
    ));
  }
}

// 2. ALT TABAN SERITLERI
for (const x of [9, 97, 185]) {
  parcalar.push(prizma(
    `taban_${x}`,
    8, BOY, 1.6,
    x, BOY / 2, 0.8
  ));
}

let model = birlestir(...parcalar);

// 3. BIRBIRINE GECMELI BAGLANTILAR
const BAGLANTI_Y = [119, 167];

if (SOL_PARCA) {
  // Sol modulun sag kenarinda disi yuvalar
  for (let i = 0; i < BAGLANTI_Y.length; i++) {
    const oyuk = prizma(
      `yuva_${i}`,
      10, 16.8, 6.8,
      EN - 4, BAGLANTI_Y[i], 8
    );

    model = cikar(model, oyuk, `disi_${i}`);
  }
} else {
  // Sag modulun sol kenarinda erkek diller
  for (let i = 0; i < BAGLANTI_Y.length; i++) {
    const dil = prizma(
      `dil_${i}`,
      12, 16, 6,
      -1, BAGLANTI_Y[i], 8
    );

    model = birlestir(model, dil);
  }
}

return model;
