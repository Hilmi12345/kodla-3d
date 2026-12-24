const suggestions = {
  INVALID_GEOMETRY: 'Katı hacmini, kapalı kabuğu ve son geçerli işlemden sonraki değişikliği kontrol edin.',
  BOOLEAN_FAILED: 'Girdi katılarını doğrulayın. Temas, kesişim ve çok küçük yüzleri kontrol edin.',
  LOFT_FAILED: 'Kesitlerin sırasını, yönünü, köşe sırasını ve kendiyle kesişimini kontrol edin.',
  SWEEP_FAILED: 'Yolun keskin dönüşlerini, kesit boyutunu ve profilin başlangıç yönünü kontrol edin.',
  SELF_INTERSECTION: 'Kesişen kontur segmentlerini ayırın ve profili yeniden doğrulayın.',
  TIMEOUT: 'Rapordaki işlemi tek başına deneyin. Kesicileri uzamsal olarak filtreleyin ve kontrollü gruplar deneyin.',
  OUT_OF_MEMORY: 'İşlemi bölün. Ara katı ve ağ boyutlarını küçültüp tepe belleği tekrar ölçün.',
  INVALID_PARAMETERS: 'Belirtilen satırdaki parametreleri ve beklenen tipleri kontrol edin.',
  DISCONNECTED_SOLIDS: 'Gövdelerin bağlantısını ve bağımsız çıktı olarak kalması gereken parçaları kontrol edin.',
  NON_MANIFOLD: 'Açık kenarları, çakışan yüzleri ve mesh toleransını kontrol edin.',
  EXPORT_FAILED: 'Geometri doğrulamasını, çıktı boyutunu ve çalışma klasörüne yazma erişimini kontrol edin.',
  WORKER_CRASHED: 'Son işlem kaydını ve motor günlüğünü inceleyin.',
  BUILD_CANCELLED: 'Gerekirse modeli yeniden üretin.'
};

export function sourceLocation(stack) {
  const match = String(stack).match(/<anonymous>:(\d+):(\d+)/);
  return match ? { line: Math.max(1, Number(match[1]) - 3), column: Number(match[2]) } : null;
}

export function buildDiagnostic({ error, operation, stage, engine, elapsedMs, memory, geometry, workerLog }) {
  const message = error.message || String(error);
  const code = error.diagnosticCode
    || (/out of memory|memory allocation failed|allocation failed.*heap/i.test(`${message}\n${workerLog ?? ''}`) ? 'OUT_OF_MEMORY' : null)
    || (error.status === 408 ? 'TIMEOUT' : null)
    || (error.status === 409 ? 'BUILD_CANCELLED' : null)
    || (error.status === 400 || error instanceof SyntaxError || /^(RangeError|TypeError)$/.test(error.name) ? 'INVALID_PARAMETERS' : null)
    || operation?.failureCode
    || (/Export|diskWrite|resultWrite/.test(stage) ? 'EXPORT_FAILED' : 'INVALID_GEOMETRY');
  const site = Number.isInteger(error.sourceLine) ? { line: error.sourceLine, column: error.sourceColumn ?? null }
    : operation?.source || sourceLocation(error.stack);
  return {
    schemaVersion: 1,
    code,
    category: code === 'TIMEOUT' || code === 'OUT_OF_MEMORY' || code === 'WORKER_CRASHED' || code === 'BUILD_CANCELLED' ? 'execution' : code === 'INVALID_PARAMETERS' ? 'input' : code === 'EXPORT_FAILED' ? 'export' : 'geometry',
    message,
    stage: stage ?? null,
    engine: engine ?? null,
    operation: operation?.name ?? null,
    part: operation?.part ?? null,
    source: site,
    parameters: operation?.parameters ?? null,
    stack: error.stack ?? null,
    engineMessage: error.cause?.message ?? workerLog ?? (operation ? message : null),
    elapsedMs: elapsedMs ?? null,
    operationElapsedMs: operation?.elapsedMs ?? null,
    memory: memory ?? null,
    geometry: geometry ?? null,
    possibleCauses: [message],
    suggestions: [suggestions[code] ?? suggestions.INVALID_GEOMETRY]
  };
}
