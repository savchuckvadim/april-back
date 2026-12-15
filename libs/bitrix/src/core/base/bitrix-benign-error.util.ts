/**
 * Ожидаемые «ошибки» Bitrix REST, которые вызывающий код обрабатывает сам:
 * в лог — предупреждение, в Telegram — ничего. Чистая функция, чтобы
 * правило было проверяемо без сети и без сборки BitrixCore.
 *
 * - ACTIVITY_IS_ALREADY_BOUND — идемпотентный повтор привязки дела,
 *   трактуется как успех;
 * - Row size too large — штатная ступень бюджетной записи смарта
 *   (CallReportSmartWriterService деградирует состав полей и сам алертит
 *   ТОЛЬКО финальный отказ; 12.08.2026 промежуточные попытки заспамили
 *   админ-чат восемью алертами за минуту);
 * - Not found у crm.{deal,lead,contact,company}.get — сущность удалена или
 *   недоступна; разбор звонков читает семью сделок, корневую сделку, лид и
 *   контакт по ссылкам из карточек и списков, и каждый читатель штатно
 *   принимает «нет» (14.09.2026: четырнадцать одинаковых алертов за день на
 *   одну удалённую сделку).
 * - Access denied у чтения реквизитов (crm.requisite.list, .link.list,
 *   .preset.list) — у учётки нет прав на реквизиты; читатель ИНН штатно
 *   показывает «реквизиты недоступны» и помнит отказ час. Раньше каждое
 *   открытие сделки на таком портале слало алерт в Telegram.
 * - MAIN_USER_FIELD_LIMIT_EXCEEDED у userfieldconfig.add — сущность (смарт)
 *   исчерпала лимит пользовательских полей (лимит на одну сущность, проверено
 *   пробой 03.11.2026); установщик смарта называет причину в
 *   админке и после первого отказа остальные поля не пробует (02.11.2026,
 *   gsr: четыре алерта за минуту на одно нажатие «Обновить смарт»).
 * - Безликий 400 «Internal server error.» у crm.item.add/update — так с
 *   13.10.2026 Битрикс сообщает о переполнении строки смарта; писатель
 *   разбора сам ужимает поля до четырёх вариантов и сам алертит ТОЛЬКО
 *   итоговый отказ с порталом и элементом (03.11.2026: около ста алертов за
 *   ночь по одной попытке на каждый вариант).
 * - Отказ voximplant.statistic.get (нет прав, тарифа или scope телефонии) —
 *   эфир и хранилище KPI по дням сами считают телефонию недоступной
 *   (хранилище — одна строка warn за ночь на портал); раньше каждая попытка
 *   ночной загрузки слала тревогу (круг 5 хранилища, 15.12.2026).
 */

export const BITRIX_BENIGN_MARKERS = [
    'ACTIVITY_IS_ALREADY_BOUND',
    'Row size too large',
] as const;

/** Методы чтения одной CRM-сущности по id. */
const CRM_ENTITY_GET_METHOD = /^crm\.(deal|lead|contact|company)\.get$/;

/** Сущность не найдена: удалена или недоступна. */
export const BITRIX_NOT_FOUND_TEXT = /not found/i;

export const BITRIX_NOT_FOUND_MARKER = 'Not found';

/** Чтение реквизитов: отказ в правах обрабатывает читатель ИНН. */
const REQUISITE_READ_METHOD =
    /^crm\.requisite\.(list|link\.list|preset\.list)$/;

/** Отказ в правах: код Битрикса или текст описания (рус./англ.). */
export const BITRIX_ACCESS_DENIED_TEXT =
    /ACCESS_DENIED|access denied|недостаточно прав/i;

export const BITRIX_ACCESS_DENIED_MARKER = 'Access denied';

/** Создание пользовательского поля: лимит полей сущности обрабатывает установщик. */
const USER_FIELD_ADD_METHOD = /^userfieldconfig\.add$/;

/** Код Битрикса: лимит пользовательских полей сущности (смарта) исчерпан. */
export const BITRIX_USER_FIELD_LIMIT_CODE = 'MAIN_USER_FIELD_LIMIT_EXCEEDED';

export const BITRIX_USER_FIELD_LIMIT_MARKER = 'User field limit exceeded';

/** Запись элемента смарта: ужатие полей под лимит строки делает писатель. */
const CRM_ITEM_WRITE_METHOD = /^crm\.item\.(add|update)$/;

/** Безликий ответ Битрикса о переполнении строки смарта (с 13.10.2026). */
export const BITRIX_OPAQUE_400_TEXT = /internal server error/i;

export const BITRIX_OPAQUE_400_MARKER = 'Opaque 400 (row size)';

/** Статистика телефонии: недоступность обрабатывают эфир и хранилище KPI. */
const TELEPHONY_STATISTIC_METHOD = /^voximplant\.statistic\.get$/;

/** Нет прав, тарифа, scope или метода телефонии на портале. */
export const BITRIX_TELEPHONY_UNAVAILABLE_TEXT =
    /ACCESS_DENIED|access denied|недостаточно прав|FEATURE_NOT_AVAILABLE_ON_CURRENT_PLAN|insufficient_scope|ERROR_METHOD_NOT_FOUND/i;

export const BITRIX_TELEPHONY_UNAVAILABLE_MARKER = 'Telephony unavailable';

/**
 * Маркер ожидаемой ошибки либо null, если ошибка настоящая и заслуживает
 * алерта.
 *
 * @param method REST-метод, например `crm.deal.get`
 * @param responseJson тело ответа Bitrix, сериализованное в строку
 */
export function benignBitrixErrorMarker(
    method: string,
    responseJson: string,
): string | null {
    const marker = BITRIX_BENIGN_MARKERS.find(text =>
        responseJson.includes(text),
    );
    if (marker) return marker;
    if (
        CRM_ENTITY_GET_METHOD.test(method) &&
        BITRIX_NOT_FOUND_TEXT.test(responseJson)
    ) {
        return BITRIX_NOT_FOUND_MARKER;
    }
    if (
        REQUISITE_READ_METHOD.test(method) &&
        BITRIX_ACCESS_DENIED_TEXT.test(responseJson)
    ) {
        return BITRIX_ACCESS_DENIED_MARKER;
    }
    if (
        USER_FIELD_ADD_METHOD.test(method) &&
        responseJson.includes(BITRIX_USER_FIELD_LIMIT_CODE)
    ) {
        return BITRIX_USER_FIELD_LIMIT_MARKER;
    }
    if (
        TELEPHONY_STATISTIC_METHOD.test(method) &&
        BITRIX_TELEPHONY_UNAVAILABLE_TEXT.test(responseJson)
    ) {
        return BITRIX_TELEPHONY_UNAVAILABLE_MARKER;
    }
    if (
        CRM_ITEM_WRITE_METHOD.test(method) &&
        responseJson.includes('400') &&
        BITRIX_OPAQUE_400_TEXT.test(responseJson)
    ) {
        return BITRIX_OPAQUE_400_MARKER;
    }
    return null;
}

/**
 * id запрошенной сущности из параметров вызова — для читаемого лога.
 * Принимает `unknown`: тело запроса приходит из нетипизированного слоя REST.
 */
export function requestedEntityId(data: unknown): string {
    if (typeof data !== 'object' || data === null) return '—';
    const params = data as Record<string, unknown>;
    const id = params.id ?? params.ID;
    return typeof id === 'number' || typeof id === 'string' ? String(id) : '—';
}
