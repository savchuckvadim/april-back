/**
 * Температура выборки модели в теле chat/completions (01.12.2026). Два
 * одинаковых прогона одних и тех же промптов на проде разошлись в 20 %
 * вердиктов: ни один запрос температуру не задавал, и действовала
 * температура поставщика по умолчанию. Теперь её можно закрепить, но только
 * явно: не задана — поля в теле нет, запрос байт в байт прежний.
 *
 * Общее для клиента VibeCode и OpenAI-совместимого адаптера шлюза: оба
 * собирают одно и то же тело запроса.
 */

/** Температура для запроса: только конечное число; иначе undefined — не слать. */
export function finiteTemperature(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}

/** Поле тела запроса: `{ temperature }` либо пусто — тело без поля. */
export function temperatureField(value: unknown): { temperature?: number } {
    const temperature = finiteTemperature(value);
    return temperature === undefined ? {} : { temperature };
}
