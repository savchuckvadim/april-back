import {
    IBitrixBatchError,
    IBitrixBatchResponseResult,
} from '@/modules/bitrix/core/interface/bitrix-api-http.intterface';

/**
 * Ошибка базы данных Битрикса в команде пачки: после неё записи ВСЕЙ пачки
 * откатываются, хотя в ответе у остальных команд выданы id.
 *
 * Наблюдение 15–17.12.2026, garantservisvoronezh, сделка 143623: отчёт о
 * презентации дважды упал на `update_base_deal_*` с ERROR_CORE «SQL query
 * error!» (строка сделки не вместила ещё одно длинное текстовое поле). У
 * план-задачи, строк «ОП KPI» и «ОП История» той же пачки в ответе были id,
 * а на портале их не оказалось — в нумерации задач осталась дыра. Отчёт при
 * этом считался принятым. «Row size too large» — тот же отказ базы с текстом
 * MySQL (так Битрикс отвечал до октября 2026).
 */
export const BITRIX_ROLLBACK_ERROR_TEXT = /SQL query error|Row size too large/i;

/** Упавшая команда пачки: ключ команды и текст ошибки Битрикса. */
export interface BatchCommandError {
    cmd: string;
    text: string;
}

const errorText = (error: IBitrixBatchError | string | null): string => {
    if (typeof error === 'string') return error;
    const parts = [error?.error, error?.error_description].filter(
        (part): part is string => typeof part === 'string' && part !== '',
    );
    return parts.length ? parts.join(' · ') : JSON.stringify(error ?? null);
};

/**
 * Ошибки команд склеенного ответа пачки. Пустой PHP-массив `result_error`
 * сериализуется как `[]` и означает «ошибок нет».
 */
export const batchCommandErrors = (
    results: ReadonlyArray<IBitrixBatchResponseResult>,
): BatchCommandError[] => {
    const errors: BatchCommandError[] = [];
    for (const chunk of results) {
        const chunkErrors = chunk?.result_error;
        if (!chunkErrors || Array.isArray(chunkErrors)) continue;
        for (const [cmd, error] of Object.entries(chunkErrors)) {
            errors.push({ cmd, text: errorText(error) });
        }
    }
    return errors;
};

/** Команда, из-за которой Битрикс откатил пачку; null — отката не было. */
export const findBatchRollback = (
    results: ReadonlyArray<IBitrixBatchResponseResult>,
): BatchCommandError | null =>
    batchCommandErrors(results).find(error =>
        BITRIX_ROLLBACK_ERROR_TEXT.test(error.text),
    ) ?? null;
