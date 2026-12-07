/**
 * Метка «расшифровка заменена» на действующей записи разбора (07.12.2026):
 * повторное распознавание в режиме «только расшифровка» заменяет текст
 * звонка, но разбор не трогает и нового не запускает. Разбор обновляется
 * переразбором по списку: запись с меткой — его кандидат всегда, даже если
 * уже переразобрана этим прогоном с теми же версиями. Новая запись разбора
 * метку не переносит — после переразбора действует обычное правило.
 *
 * Чистые типы и функции без DI.
 */

/** Поле `user_result` записи `agent-analysis`: ISO-время замены расшифровки. */
export const REANALYSIS_TRANSCRIPT_REPLACED_FIELD = 'transcriptReplacedAt';

/** Время замены расшифровки по записи разбора; метки нет — null. */
export function transcriptReplacedAtOf(userResult: unknown): string | null {
    if (typeof userResult !== 'object' || userResult === null) return null;
    const value = (userResult as Record<string, unknown>)[
        REANALYSIS_TRANSCRIPT_REPLACED_FIELD
    ];
    return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * `user_result` с меткой замены расшифровки: прежняя нагрузка как есть,
 * поверх — время замены (повторная замена обновляет время). Не объект
 * (пусто, строка, массив) — только метка.
 */
export function withTranscriptReplacedMark(
    userResult: unknown,
    replacedAt: Date,
): Record<string, unknown> {
    const base =
        typeof userResult === 'object' &&
        userResult !== null &&
        !Array.isArray(userResult)
            ? (userResult as Record<string, unknown>)
            : {};
    return {
        ...base,
        [REANALYSIS_TRANSCRIPT_REPLACED_FIELD]: replacedAt.toISOString(),
    };
}
