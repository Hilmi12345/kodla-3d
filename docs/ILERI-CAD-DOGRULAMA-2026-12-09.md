# İleri CAD doğrulaması · 9 Aralık 2026

## KAFI TOWER V2

Özgün V1 ve V2 kaynakları çalışan kurulumun geçmiş üretimlerinden alındı. V2 SHA-256 `3bbba4d44b78c9c8a68e3cfa5db16746d2109da953f6cd3d952e9fd07194ac77`. Kod ana gövdede 14 × 2 × 5 kesici ve üst katta 2 × 7 kesici oluşturuyor. 154 kesici, bütün kesicilerin cephede 154 görünür oyuk bıraktığını tek başına kanıtlamaz.

| Ölçüm | Eski motor | Güncellenen motor |
| --- | --- | --- |
| Özgün V2 ve varsayılan HTTP bütçesi | 60,3 sn sonunda HTTP 408 | Özgün kodda son 21 parçalık birleşim ayrı bir darboğaz. Referans çalışması 318 CPU saniyesi ve 1.215 MiB RSS gözleminde kesildi. |
| İlk 20 pencerenin Boolean çıkarımı | 39,2 sn. Ana loft yaklaşık 0,14 sn. | İlk grup yaklaşık 17 sn. Özgün kodun pencere adımları, üst kat ve diğer parçalar yaklaşık 105 sn sonra son birleşime ulaştı. |
| Aynı cephe ve üst kat kesicilerini toplu uygulayan, son durumda bağımsız katıları koruyan V2 montajı | — | 113,1 sn, yaklaşık 750 MiB örneklenen tepe RSS, 181 × 150 × 300 mm, 21 geçerli katı. |

İlk zaman aşımı yoğun eğri yüzey–kesici Boolean işleminde oluştu. OpenCascade iki şekilli Cut kurucusunda `Build` çağırıyor. Önceki Kodla 3D kodu hemen ardından tekrar `Build` çağırıyordu. Yeni kod araç listelerini boş kurucudan ayarlıyor ve her işlem için yalnız bir `Build` çağrısı yapıyor. [OpenCascade 7.9 Cut kaynak kodu](https://github.com/Open-Cascade-SAS/OCCT/blob/V7_9_0/src/BRepAlgoAPI/BRepAlgoAPI_Cut.cxx)

V2 montaj sürümü geometriyi STL, STEP, GLB, parça STL ve altı görünüş olarak verdi. Görünüşlerde ana gövde, balkon ve cephe detayları incelendi. 48.534 üçgenli STL'de sıfır açık ve sıfır non-manifold kenar bulundu. BVH taraması ortak köşesi olmayan üçgenlerde temas veya kesişim bildirdi. Bu çıktı montaj incelemesi içindir. 300 mm yükseklik AD5X'in 220 mm kenar sınırını aşar ve altı eksen hizalı yönün hiçbiri modele tek parça olarak yer açmaz.

## Altı benchmark

Ham ölçü ve dosya hash'leri [benchmark JSON](./ILERİ-CAD-BENCHMARK-2026-12-09.json) içinde. Yeniden çalıştırmak için `npm run benchmark:advanced`.

| Model | Worker süresi | Örneklenen tepe RSS | Katı | STL üçgen |
| --- | ---: | ---: | ---: | ---: |
| İris | 2,45 sn | 341 MiB | 9 | 4.048 |
| Jet motoru maketi | 2,65 sn | 311 MiB | 12 | 6.516 |
| 18 kat ve 162 pencere kesicili kavisli kule | 15,64 sn | 615 MiB | 18 | 32.648 |
| Modüler masa istasyonu | 2,01 sn | 293 MiB | 3 | 116 |
| Dört renkli şehir | 3,78 sn | 346 MiB | 9 | 396 |
| Döner takvim maketi | 1,26 sn | 282 MiB | 3 | 1.008 |

Altı modelin açık ve non-manifold kenar sayısı sıfırdı. İkinci istekte cache'den indirilen üretim dosyalarının SHA-256 değerleri ilk istekle eşleşti. Bu ölçüm sıcak cache tekrarını anlatır. ayna, mekanik hareket, gerçek baskı ve başka makinede süre aynı kapsamda ölçülmedi.

## Flash Studio içe aktarımı

Çalışan Flash Studio CLI, standart rozet 3MF'si için yaklaşık 38 × 38 × 4 mm, 1.012 üçgen, üç parça ve `manifold = yes` bildirdi. Geri dışa aktarılan proje tek filament yuvası içerdi. Kodla 3D dosyası üç standart gösterim rengini taşıyor, ancak bu Flash Studio sürümünde kullanıcı üç parçanın filament yuvalarını seçmeli. Geri dışa aktarım CLI'de model paketini oluşturdu. OpenGL başlatılamadığı için bu koşuda dilimleyici önizleme küçük resmi üretilmedi. [Flashforge çok renkli baskı kılavuzu](https://wiki.flashforge.com/en/ad5x/manual/print_via_orca_flashforge) · [3MF Core](https://3mf.io/spec/)

## Kalan sınırlar

Uzun V2'nin tek birleşik katısı tamamlanmadı. Montaj sürümü kullanılabilir yerel çıktı. Baskı analizi ortak köşesi olmayan üçgen çiftlerinde sınırlı kesişim taraması yapar. Tam yüzey sertifikası, profil boyunca her noktada sabit derinlik, kılavuz eğrisine temas zorunluluğu olan tam loft, G-code ve baskı süresi hesapları ayrı çalışma gerektirir. Değişmeyen parçaların kaynaklar arası kalıcı BRep cache'i ve aynı worker içinde paralel OpenCascade yürütme bu sürümde bulunmaz.
