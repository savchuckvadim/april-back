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
 * Длина поля «Номер» документа «Счёт на оплату» в 1С: Бухгалтерии. Бухгалтер
 * вводит туда наш номер счёта, поэтому запасной номер в неё укладывается
 * всегда. Номер нумератора длиннее поля уходит в лог.
 */
export const ONEC_DOCUMENT_NUMBER_MAX_LENGTH = 11;

/**
 * Меньше места запасному номеру не отводится: под «-1», «-2»… счетов одной
 * генерации хватает трёх знаков (до 99 счетов).
 */
const FALLBACK_MIN_LENGTH = 8;

/** Хвост обычного запасного номера в худшем случае: месяц 2, «-», случайное 2, день 2. */
const CLASSIC_TAIL_MAX_LENGTH = 7;

/** Месяц (до 2 знаков) и «-» номера без дня. */
const MONTH_AND_DASH_MAX_LENGTH = 3;

/** Случайное число от 1 до наибольшего из `width` цифр: 99 при двух. */
const randomUpTo = (width: number): number =>
    Math.floor(Math.random() * (10 ** width - 1)) + 1;

/**
 * Запасной номер документа, когда у реквизитов нет нумератора этого типа.
 *
 * Обычный вид `${rqId}${месяц}-${случайное}${день}`: случайное от 1 до 99,
 * месяц и день без ведущего нуля. Худший случай при rqId из 4 знаков:
 * 4 + 2 + 1 + 2 + 2 = 11, ровно поле номера счёта 1С.
 *
 * `maxLength` — сколько знаков номеру можно занять (не меньше 8): генерация
 * с несколькими счетами пристраивает к номеру «-1», «-2»… и оставляет под
 * них место. Худший случай обычного вида не влезает — номер без дня,
 * случайная часть занимает остаток места, не меньше двух цифр
 * (`${rqId}${месяц}-${случайное}`). Не влезает и так (rqId длиннее, чем
 * позволяет место) — вместо rqId его последние цифры. Совпадение с уже
 * выданным номером ловит сверка с журналом у вызывающего.
 */
export function fallbackDocumentNumber(
    rqId: number,
    maxLength: number = ONEC_DOCUMENT_NUMBER_MAX_LENGTH,
): string {
    const now = new Date();
    const day = now.getDate();
    const month = now.getMonth() + 1;
    const limit = Math.max(maxLength, FALLBACK_MIN_LENGTH);
    const rq = String(rqId);

    if (rq.length + CLASSIC_TAIL_MAX_LENGTH <= limit) {
        return `${rq}${month}-${randomUpTo(2)}${day}`;
    }
    const width = limit - rq.length - MONTH_AND_DASH_MAX_LENGTH;
    if (width >= 2) {
        return `${rq}${month}-${randomUpTo(width)}`;
    }
    const tail = rq.slice(-(limit - MONTH_AND_DASH_MAX_LENGTH - 2));
    return `${tail}${month}-${randomUpTo(2)}`;
}
