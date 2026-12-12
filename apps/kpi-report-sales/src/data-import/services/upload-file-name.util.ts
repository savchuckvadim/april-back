/** Запасное имя, если браузер не прислал имени файла. */
export const DATA_IMPORT_UPLOAD_FALLBACK_NAME = 'upload';

/**
 * multer отдаёт имя файла в latin1: кириллица («Шаблон.xlsx») приходит
 * кракозябрами («Ð¨Ð°Ð±Ð»Ð¾Ð½.xlsx»). Имя из символов до 0xFF читаем как
 * байты utf8; не вышло (в результате «�») или имя уже нормальное (есть
 * символы старше 0xFF) — оставляем как есть. Повторный вызов безопасен.
 * Та же логика, что recodeLatin1Name в provider-image конструктора.
 */
export const recodeUploadFileName = (name: string | undefined): string => {
    if (!name) return DATA_IMPORT_UPLOAD_FALLBACK_NAME;
    if ([...name].some(char => char.charCodeAt(0) > 0xff)) return name;
    const recoded = Buffer.from(name, 'latin1').toString('utf8');
    return recoded.includes('�') ? name : recoded;
};
