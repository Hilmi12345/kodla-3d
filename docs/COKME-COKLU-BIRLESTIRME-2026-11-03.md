# Çoklu birleştirmede worker çökmesi — 3 Kasım 2026

Gerçek hata: worker.log içinde `TypeError: Converting circular structure to JSON`, `model-worker.mjs:307`. STEP yazımı tamamlanmış, resultWrite aşaması çökmüştü. Son iki kullanıcı denemesinde aynı kayıt vardı.

Sebep: `birlestir(...parcalar)` çağrısı eski `(a,b,ad)` imzasına yüzlerce parça veriyordu. Üçüncü Parca nesnesi isim alanına taşınıyor; diğer parçalar hiç işlenmiyordu. Motor nesnesindeki dairesel `parent` referansı sonuç JSON’unu çökertiyordu.

Çözüm: `birlestir` iki veya daha çok parçayı dengeli ağaçla birleştiriyor; isteğe bağlı son metin adı ve eski `(a,b,ad)` korunuyor. Tüm parçalar işleme başlamadan doğrulanıyor. Parça ve Boolean işlem adları metin olmak zorunda; geçersiz ad kontrollü 422 veriyor.

Doğrulama: çalışan localhost:8765 API’sinde üç parça/2600 mm³, adlandırılmış çoklu birleştirme, eski iki parça/1800 mm³ ve geçersiz ad 422 geçti. Var olan CAD yüz kaynağı/önizleme testi ayrıca izole sunucuda geçti.

Gerçek Dreame rampa kaynağı değiştirilmeden `scripts/fixtures/dreame-rampa-v5-regression.js` altında korundu. Sol 19,17 sn, sağ 19,07 sn içinde STL/STEP üretti. Her ikisinde 409 ağaç düğümü var. Ölçüler 290,8×200×72,2 mm; sol 12, sağ 13 katı. Kaynaktaki 195×200×50 hedefiyle uyuşmuyor. Bu ayrı model/koordinat problemi kullanıcıya bildirildi; tasarım veya baskı kalitesi onaylanmadı. Kullanıcının geçici modeli değiştirilmedi.

Tekrar: `node scripts/verify-multi-union.mjs --rampa`. Var olan parça/yüz testi: `node scripts/verify-isolated.mjs scripts/verify-cad-provenance.mjs`.
