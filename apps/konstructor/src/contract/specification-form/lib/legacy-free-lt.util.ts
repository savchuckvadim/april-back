/**
 * Бесплатный LegalTech комплекта для легаси-клиентов (init-form отчёта о
 * поставке) — порт Laravel `SupplyController::getSpecification`
 * (online/app, строки ~2860-2898).
 *
 * Легаси-фронт присылает:
 *  - `complect.lt` — номера LT-сервисов, входящих в комплект бесплатно
 *    (у Гарант-Юриста: 0 «Сутяжник», 1 «Конструктор правовых документов»);
 *  - `legalTech.packages` — пакеты по весу: ключ = число сервисов
 *    («2» Малый, «5» Средний, «10» Большой);
 *  - `legalTech.value` — каталог сервисов с номерами; в массиве бывают
 *    `null`-«дыры».
 *
 * Пакет — `packages[вес]`, где вес = число сервисов комплекта, и сервисы
 * 16, 1000, 1001 весят вдвое (+1). Состав — сервисы каталога с номерами из
 * `complect.lt`, он считается всегда. Пакета такого веса нет (у «Офиса»
 * вес 6, пакеты 2/4/5/10) — вместо названия пакета пометка «собран
 * нестандартно» с весом: Laravel в этом случае молча терял бесплатный LT, и
 * отчёт о поставке выходил без него (gsr, сделка 219603, 01.12.2026).
 *
 * Без этого расчёта (Nest до 17.11.2026) пункты спецификации
 * `specification_lt_free*` были пустыми, и бесплатный LT пропадал из отчёта
 * о поставке и из комментария заявки RPA.
 */
export interface LegacyFreeLt {
    freePacket: string;
    freeServices: string[];
}

/** Сервисы, которые в весе пакета считаются дважды (Laravel: in_array strict). */
const DOUBLE_WEIGHT_LT_NUMBERS = [16, 1000, 1001];

const EMPTY: LegacyFreeLt = { freePacket: '', freeServices: [] };

/** Вместо названия пакета, когда пакета такого веса нет. */
export const nonstandardFreeLtTitle = (weight: number): string =>
    `собран нестандартно (вес ${weight}, пакета такого веса нет)`;

const asRecord = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;

const toNumbers = (value: unknown): number[] =>
    Array.isArray(value)
        ? value
              .map(item => Number(item))
              .filter(item => Number.isFinite(item))
        : [];

export const legacyFreeLt = (
    complectLt: unknown,
    legalTech: unknown,
): LegacyFreeLt => {
    const numbers = toNumbers(complectLt);
    if (!numbers.length) return EMPTY;

    const lt = asRecord(legalTech);
    const catalog = Array.isArray(lt?.value) ? lt.value : [];
    const freeServices = catalog
        .map(asRecord)
        .filter(
            (service): service is Record<string, unknown> =>
                service !== null &&
                typeof service.name === 'string' &&
                service.name !== '' &&
                numbers.includes(Number(service.number)),
        )
        .map(service => service.name as string);
    if (!freeServices.length) return EMPTY;

    const weight =
        numbers.length +
        DOUBLE_WEIGHT_LT_NUMBERS.filter(code => numbers.includes(code)).length;
    const packet = asRecord(asRecord(lt?.packages)?.[String(weight)]);
    const packetName =
        typeof packet?.fullName === 'string' ? packet.fullName.trim() : '';

    return {
        freePacket: packetName || nonstandardFreeLtTitle(weight),
        freeServices,
    };
};
