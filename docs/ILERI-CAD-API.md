# İleri CAD modelleme sözleşmesi

Bu sayfadaki komutlar CAD modunda çalışır. Mesafeler mm, açılar derece, üç boyutlu koordinatlar sağ yönlü XYZ'dir. Model `Parca` ile döner. Vektör ve çizim döndüren komutları sonraki modelleme işleminde kullan. Organik SDF için [ayrı sözleşme](./ORGANIK-API-REFERANSI.md) geçerlidir.

## Boolean ve geometri doğrulama

| Komut | Girdi ve davranış |
| --- | --- |
| `birlestir(...parcalar, ad?)` | En az iki `Parca`. Son argüman isteğe bağlı metin. Tüm katılar gerçek Boolean birleşimine girer. |
| `cikar(a, b, ad = a.ad)` | İki `Parca`. İkinci katının hacmini birinciden çıkarır. |
| `compound({ad = 'Parça grubu', parcalar})` | Bir veya daha fazla `Parca`. Boolean uygulamadan bağımsız geometrileri tek ağaçta toplar. Parçalar birbirinin içine giriyorsa birleşik STL bunları birleştirmez. |
| `topluCikar({hedef, kesiciler, ad = hedef.ad})` | Hedef `Parca`, kesiciler `Parca[]`. Hedefin sınır kutusu dışında kalan kesiciler elenir. Kalanlar bir OpenCascade işleminde uygulanır. Boş dizi hedefi döndürür. |
| `topluBirlestir({parcalar, ad = parcalar[0].ad})` | `Parca[]`. Boolean birleştirme öncesi ve sonrası katı doğrulaması yapar. Bağımsız parçaları gruplamak için `compound` veya `montaj` kullan. |
| `topluKesisim({hedef, parcalar, ad = hedef.ad})` | `hedef` ile her `Parca`nın ortak hacmi. Boş kesişim hata döndürür. |
| `geometriDogrula({parca})` | `{valid, solids, volumeMm3}`. OpenCascade BRep denetimi ve pozitif katı hacmi. Üretim dosyasının baskı denetimi ayrıdır. |

```js
const hedef = kutu({ genislik: 32, derinlik: 20, yukseklik: 6 });
const kesiciler = [-8, 0, 8].map(x => silindir({ cap: 4, yukseklik: 8 }).tasi(x, 0, -1));
const model = topluCikar({ hedef, kesiciler, ad: 'Üç delikli panel' });
if (!geometriDogrula({ parca: model }).valid) throw Error('Panel geçersiz.');
return model;
```

Geometrik dış nokta filtresi bir optimizasyondur. Sınır kutuları kesişen bir kesici gerçek yüzeye değmeyebilir. Bu durumda geometri değişmeden kalabilir. Katı modellemesinde OpenCascade'in normal yüz/kenar sadeleştirmesi kullanılır. Geçersiz girişler sessiz onarım veya mesh dönüşümü yerine hata verir.

## Kavisli yüzeyler

`yuzeyler({parca})` yüzey indekslerini, yüzey tipini, merkezleri ve gerçek UV aralıklarını listeler. İndeksi her topoloji revizyonunda yeniden bul. `yuzeyNoktasi({parca, yuzey, uv = [0.5,0.5]})`, normalize UV'den gerçek nokta, dış normal, teğet çerçevesi ve Gauss/ortalama eğrilik döndürür. Kırpılmış alan dışındaki veya tekil UV hata verir.

| Komut | Girdi ve davranış |
| --- | --- |
| `yuzeyeHizala({parca, hedef, yuzey, uv, mesafe = 0, ad = parca.ad})` | Yerel orijini seçili noktaya, parça +Z eksenini normal yönüne taşır. Mesafe normal boyunca mm. |
| `yuzeyDeseni({parca, hedef, yuzey, noktalar, mesafe = 0})` | UV çiftlerinden `Parca[]` üretir. Deseni bir geometriye uygulamak için toplu Boolean kullan. |
| `yuzeyKonturu({parca, yuzey, noktalar})` | En az üç UV çifti. Konturu doğrudan yüzey parametrelerinde kapalı OpenCascade `Wire` olarak döndürür. |
| `yuzeyeDetay({hedef, parca, yuzey, uv, derinlik = 1, etki = 'oyuk'})` | `oyuk` ya da `kabartma`. Normal hizada gerçek Boolean uygular. Profilün tamamında eşit geodezik derinlik vaat etmez. Detay katısının Z kalınlığı derinlikten büyük olmalı. |
| `geometriProjeksiyonu({parca, duzlem = 'XY'})` | Replicad düzlem adıyla `{visible, hidden}` çizimleri. Perspektif yerine geometrik kenar projeksiyonu. |

```js
const hedef = silindir({ cap: 20, yukseklik: 12 });
const yuzey = yuzeyler({ parca: hedef }).find(y => y.tur === 'CYLINDRE').index;
const parca = kutu({ genislik: 2, derinlik: 2, yukseklik: 4 });
const kesiciler = yuzeyDeseni({ parca, hedef, yuzey, noktalar: [[0.25,0.5],[0.75,0.5]], mesafe: -2 });
return topluCikar({ hedef, kesiciler });
```

## Eğriler, kabuk ve bölme

| Komut | Girdi ve davranış |
| --- | --- |
| `profilSupur({ad, profil, yol, frenet = false, gecis = 'transformed', egri = 'cizgi', tolerans = 0.001})` | Mevcut çizgisel sweep. `egri` ayrıca `bezier` veya `bspline` olabilir. `yol` XYZ kontrol noktalarıdır. B-spline yaklaşım toleransı mm. |
| `degiskenSupur({ad, yol, kesitler, egri = 'bspline', kilavuz?, tolerans = 0.001})` | `kesitler: [{t, profil: [[u,v], ...]}]`. Artan t dizisi 0'dan 1'e. İsteğe bağlı XYZ kılavuzu çerçeve yönünü belirler. Kılavuzla temas veya tam NURBS loft interpolasyonu bu komutun sözleşmesine girmez. |
| `daireselDesen({parca, adet = 2, aci = 360, eksen = 'Z', merkez = [0,0,0]})` | 1–200 `Parca` döndürür. Tam turda ilk ve son dönüş aynı konuma kopyalanmaz. |
| `egriDeseni({parca, yol, adet = 2, egri = 'bspline'})` | 2–200 `Parca`. Yerel Z eğrinin teğet yönüne hizalanır. Eşit eğri parametresi geometrik olarak eşit yay aralığı sayılmaz. |
| `kenarIsle({parca, indeksler, mm, islem = 'fillet'})` | `parca.sekil.edges` dizisindeki indekslere yuvarlatma veya `chamfer` uygular. Sonuç katı denetiminden geçer. |
| `kabuk({parca, yuzey, kalinlik = 2})` | İndeksle seçilen yüzü açar ve duvar kalınlığı uygular. İçeri sığmayan ofset hata verir. |
| `duzlemleBol({parca, eksen = 'Z', mm = 0})` | `[negatifTaraf, pozitifTaraf]`. Eksen adı veya normal vektör. Düzlem her iki tarafta katı bırakmalı. |
| `hacmeBol({parca, boyutlar = [220,220,220]})` | XYZ yönlerinde sınırı aşan katıyı eşit dilimlere ayırır ve `Parca[]` döndürür. Boş kesme düzleminde hata verir. Parçalar kaynak koordinatında kalır. |
| `gecmeBaglantisi({cap = 5, boy = 6, tolerans = 0.2})` | `{pim, yuva}`. Yuva bir kesici katıdır. Tolerans radyaldir. Yerleşimi ve duvar et kalınlığını tasarım belirler. |

```js
const profil = r => [[-r,-r],[r,-r],[r,r],[-r,r]];
return degiskenSupur({
  egri: 'bezier', yol: [[0,0,0],[0,0,9],[0,0,18]],
  kesitler: [{ t: 0, profil: profil(2) }, { t: 0.5, profil: profil(3) }, { t: 1, profil: profil(1) }]
});
```

Loft ve sweep profillerinde aynı yönde sıralanmış kapalı konturlar kullan. Aynı veya kesişen kenarlar, tutarsız yönler ve geçersiz kesit sırası hata verir.

## Montaj ve renk

`montaj({ad = 'Montaj', parcalar})` bağımsız katıları korur. `parcalar` dizisindeki her girdide `parca: Parca` ve isteğe bağlı `id: string`, `renk: '#RRGGBB'`, `malzeme: string`, `filament: string`, `konum: [x,y,z]`, `donus: [x,y,z]`, `gorunur: boolean` bulunur. Konum ve dönüş sıfır, görünürlük varsayılanı `true` değeridir. Dönüş XYZ sırasıyla yerel orijin etrafında uygulanır, ardından öteleme yapılır. Alt montajların parça kimlikleri ve dönüşümleri kendi yapraklarında tanımlanır. Görünürlük önizlemeyi etkiler, çıktı kümesi bütün montajı içerir.

`montajParcasiDegistir({hedef, id, parca})` doğrudan bir montaj parçasını kimliğiyle değiştirir. Renk, malzeme, konum ve dönüş korunur. Parça silmek için montaj girdi listesini düzenle. Browser parça ağacı ile API `parts` ve `partFiles` aynı parça kimliğini kullanır.

```js
const taban = kutu({ ad: 'Taban', genislik: 20, derinlik: 20, yukseklik: 4 });
const kapak = silindir({ ad: 'Kapak', cap: 14, yukseklik: 3 });
return montaj({ parcalar: [
  { parca: taban, id: 'taban', malzeme: 'PLA', renk: '#203F66' },
  { parca: kapak, id: 'kapak', konum: [0,0,4.2], renk: '#F3B33D', filament: 'Sarı PLA' }
] });
```

`renkliMontaj` iki veya daha fazla renkli, çakışmayan CAD katısı için 3MF de üretir. Montaj STL, parça STL, STEP montajı ve metre birimli renkli GLB sunar. 3MF temel malzeme rengini standart biçimde içerir. Flash Studio / Orca-Flashforge içe aktarımında model parçaları gelir. Filament yuvasına otomatik atama ürün ve profil desteğine bağlıdır.

## Logo ve yazı

`svgLogo({svg?, yollar?, olcek = 1, kalinlik = 1, ad = 'SVG logo'})` kapalı SVG `path` dizisini veya bu path'leri taşıyan SVG metnini kabul eder. `M L H V Q C Z` mutlak ve göreli komutları işlenir. İç içe konturlar delik oluşturabilir. SVG'deki Y ekseni CAD XY düzlemine çevrilir. Transform, stroke, yay komutu ve hazır SVG şekillerini önceden kapalı path'e dönüştür.

`await yazi({metin, fontDosyasi?, boyut = 10, kalinlik = 1, harfAraligi = 0, hizalama = 'sol', ad?})` TTF ve OTF konturlarını XY düzleminde gerçek katı olarak yükseltir. Windows varsayılanı Arial. Diğer sistemlerde yerel font dosyası belirt. Font dış girdidir ve bu API ile üretilen sonuç cache'e yazılmaz. Hizalama `sol`, `orta` veya `sag`. Negatif harf aralığına üretim öncesi geometri denetimi uygula.

```js
const isaret = await yazi({ metin: 'KAFİ', boyut: 12, kalinlik: 2, hizalama: 'orta' });
return isaret;
```

Kavisli yüzeyde yazıyı `yuzeyeHizala` ile teğet düzleme oturt. Oyuk veya kabartma için `yuzeyeDetay` ile hedefi işle. Uzun bir kelimeyi yüzeye oturturken harfleri ayrı UV noktalarına yerleştirebilirsin.

## Üretim raporu

Başarılı build yanıtından `runId`, `sourceHash`, `geometryValidation`, `profile`, `meshReport`, `parts` ve `files` alanlarını al. Altı görünüşü `files.visual` üzerinden oku. `POST /api/analyze` ile baskı hacmi, örnek kalınlık, eğim, ortak köşesi olmayan üçgenlerin kesişim taraması ve önceki üretimin ölçü farkını hesapla. Ajan, ayrık ve açık kenarlı katıları baskı uygunluğu açısından incelemeli. Yazıcının dilimleme süresi, kesin minimum kalınlık ve otomatik destek çıktısı rapordan çıkarılamaz.
