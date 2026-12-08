/**
 * «ОП Текущая история работы» (`op_history`) в формате старого приложения
 * (порт `EventReportEntityHistoryService.php`, gsirk). Включается
 * настройкой портала `with_op_history_legacy`.
 *
 * Запись: `ДД.ММ.ГГГГ (Имя Фамилия) - комментарий`; у отказа после даты
 * ` __ РЕЗЮМЕ __ `, в конце ` _________    `. Новая запись дописывается в
 * КОНЕЦ через `  |  `; поле длиннее лимита — срезается начало (самые
 * старые записи). Лимит в старом приложении был 1340, по просьбе
 * владельца поднят до 4000 — столько поле уже принимает на проде.
 */

export const OP_HISTORY_LEGACY_LIMIT = 4000;

const SEPARATOR = '  |  ';
const FAIL_MARK = ' __ РЕЗЮМЕ __ ';
const FAIL_TAIL = ' _________    ';

export interface OpHistoryLegacyEntry {
    /** Дата отчёта `ДД.ММ.ГГГГ` в часовом поясе портала. */
    readonly date: string;
    /** «Имя Фамилия» отправившего отчёт; может быть пустым. */
    readonly author: string;
    /** Комментарий отчёта как его ввёл менеджер. */
    readonly comment: string;
    /** Отказ — запись помечается как резюме. */
    readonly isFail: boolean;
}

/** Одна запись истории в формате старого приложения. */
export const buildOpHistoryLegacyEntry = (
    entry: OpHistoryLegacyEntry,
): string =>
    entry.date +
    (entry.isFail ? FAIL_MARK : '') +
    ` (${entry.author}) - ${entry.comment}` +
    (entry.isFail ? FAIL_TAIL : '');

/** Дописать запись в конец истории и срезать начало сверх лимита. */
export const appendOpHistoryLegacy = (
    previous: string,
    entry: string,
    limit: number = OP_HISTORY_LEGACY_LIMIT,
): string => {
    const joined = previous ? `${previous}${SEPARATOR}${entry}` : entry;
    // По символам, а не UTF-16: срез не должен рвать эмодзи пополам.
    const chars = Array.from(joined);
    return chars.length > limit
        ? chars.slice(chars.length - limit).join('')
        : joined;
};

/** «Имя Фамилия» из пользователя Битрикса, пустые части пропускаются. */
export const opHistoryLegacyAuthor = (user?: {
    readonly NAME?: string;
    readonly LAST_NAME?: string;
}): string =>
    [user?.NAME, user?.LAST_NAME]
        .map(part => (part ?? '').trim())
        .filter(Boolean)
        .join(' ');
