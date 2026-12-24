const colors = ['#28465E', '#E2AE53', '#F0EBDD', '#77A38C'];
const blocks = [];
for (let row = 0; row < 3; row++) {
  for (let column = 0; column < 3; column++) {
    const index = row * 3 + column;
    const building = kutu({
      ad: `Şehir modülü ${index + 1}`, genislik: 19, derinlik: 19, yukseklik: 8 + ((index * 11) % 31)
    }).pah(0.6).tasi(24 * column, 24 * row, 0);
    blocks.push({ parca: building, renk: colors[index % colors.length] });
  }
}
return renkliMontaj({ ad: 'Dört renkli modüler şehir', parcalar: blocks });
