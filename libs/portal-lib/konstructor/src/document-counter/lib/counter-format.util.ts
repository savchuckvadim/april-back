interface FormatNumberParts {
    prefix: string | null;
    postfix: string | null;
    day: boolean;
    month: boolean;
    year: boolean;
}

/**
 * Правило шага счётчика: значение, которое получит следующий документ.
 * Единый источник для `next` (инкремент в транзакции репозитория) и
 * `preview` (просмотр без записи), чтобы два пути не разошлись.
 */
export function nextCounterValue(count: number, size: number): number {
    return count + size;
}

export function formatDocumentNumber(
    pivot: FormatNumberParts,
    currentCount: number,
): string {
    const now = new Date();
    const parts: string[] = [];

    if (pivot.prefix) {
        parts.push(pivot.prefix);
    }

    parts.push(String(currentCount));

    if (pivot.day) {
        parts.push(String(now.getDate()).padStart(2, '0'));
    }
    if (pivot.month) {
        parts.push(String(now.getMonth() + 1).padStart(2, '0'));
    }
    if (pivot.year) {
        parts.push(String(now.getFullYear()));
    }

    if (pivot.postfix) {
        parts.push(pivot.postfix);
    }

    return parts.join('-');
}

/**
 * Запасной номер КП-предложения и договора, когда у реквизитов нет
 * нумератора этого типа: `${rqId}${месяц}-${случайное 1–99}${день}`, как
 * было всегда. Для счетов — `fallbackInvoiceNumber`.
 */
export function fallbackDocumentNumber(rqId: number): string {
    const now = new Date();
    const day = now.getDate();
    const month = now.getMonth() + 1;
    const random = Math.floor(Math.random() * 99) + 1;
    return `${rqId}${month}-${random}${day}`;
}

/**
 * Длина поля «Номер» документа «Счёт на оплату» в 1С: Бухгалтерии. Бухгалтер
 * вводит туда наш номер счёта, поэтому запасной номер счёта в неё
 * укладывается всегда. Номер нумератора длиннее поля уходит в лог.
 */
export const ONEC_DOCUMENT_NUMBER_MAX_LENGTH = 11;

/**
 * Место под запасной номер счёта, когда число счетов генерации неизвестно
 * (экран КП берёт номер заранее): 11 знаков 1С минус «-9».
 */
export const INVOICE_FALLBACK_BASE_MAX_LENGTH = 9;

/**
 * Меньше места запасному номеру не отводится: под «-1», «-2»… счетов одной
 * генерации хватает трёх знаков (до 99 счетов).
 */
const FALLBACK_MIN_LENGTH = 8;

/** Шире случайная часть не нужна: 10⁶ значений на реквизиты. */
const FALLBACK_RANDOM_MAX_WIDTH = 6;

/** Случайная часть — меньше двух цифр не бывает. */
const FALLBACK_RANDOM_MIN_WIDTH = 2;

/** Случайные цифры заданной ширины, с ведущими нулями: «0042». */
const randomDigits = (width: number): string =>
    String(Math.floor(Math.random() * 10 ** width)).padStart(width, '0');

/**
 * Запасной номер счёта, когда у реквизитов нет нумератора счетов:
 * `${rqId}-${случайные цифры}`. Дефис отделяет rqId, поэтому номера разных
 * реквизитов не совпадают; случайная часть занимает всё оставшееся место
 * (до 6 цифр, с ведущими нулями).
 *
 * `maxLength` — сколько знаков номеру можно занять (не меньше 8). По
 * умолчанию 9: экран КП не знает, сколько счетов будет в генерации, и место
 * под «-9» остаётся всегда. Ручка «только счёт» знает план и отводит 11 на
 * один счёт, 9 до десяти. Худший случай при rqId из 4 знаков: `1234-5678`
 * (9 знаков, с «-9» — 11) и `1234-567890` (11) для одного счёта.
 *
 * rqId длиннее, чем позволяет место (от 6 знаков при 9): вместо rqId его
 * последние цифры, тогда занятость номера вызывающий сверяет по всем
 * реквизитам портала. Совпадение с уже выданным номером ловит сверка с
 * журналом у вызывающего.
 */
export function fallbackInvoiceNumber(
    rqId: number,
    maxLength: number = INVOICE_FALLBACK_BASE_MAX_LENGTH,
): string {
    const limit = Math.max(maxLength, FALLBACK_MIN_LENGTH);
    const rq = String(rqId);
    const room = limit - rq.length - 1;
    if (room >= FALLBACK_RANDOM_MIN_WIDTH) {
        return `${rq}-${randomDigits(Math.min(room, FALLBACK_RANDOM_MAX_WIDTH))}`;
    }
    const tail = rq.slice(-(limit - 1 - FALLBACK_RANDOM_MIN_WIDTH));
    return `${tail}-${randomDigits(FALLBACK_RANDOM_MIN_WIDTH)}`;
}
