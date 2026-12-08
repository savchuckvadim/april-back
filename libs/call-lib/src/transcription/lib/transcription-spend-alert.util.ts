import { spendMonthLabel } from './transcription-spend-month.util';
import type { SpendTotals } from './transcription-spend.util';

/**
 * Месячный лимит Яндекса портала (16.11.2026) — чистые правила оповещения.
 * Отдельно от правил расхода (transcription-spend.util), который их
 * ре-экспортирует. Сумма — `totals.rub`, то есть только Яндекс: Cloud.ru
 * считается отдельно (`cloudruRub`) и в лимит Яндекса не входит.
 */

/** Достигнут ли месячный лимит Яндекса; лимит не задан — нет. */
export function yandexBudgetReached(
    spentRub: number,
    budgetRub: number | null | undefined,
): boolean {
    return (
        typeof budgetRub === 'number' && budgetRub > 0 && spentRub >= budgetRub
    );
}

/**
 * Оповещение о достигнутом месячном лимите Яндекса. Только сообщает:
 * маршрут распознавания не меняется — отключать Яндекс и на что его
 * заменить, решает человек в настройках AI портала.
 */
export function yandexBudgetAlertText(input: {
    domain: string;
    month: string;
    budgetRub: number;
    totals: Pick<SpendTotals, 'rub' | 'yandexMinutes' | 'yandexCalls'>;
}): string {
    return (
        `Яндекс: портал ${input.domain} за ${spendMonthLabel(input.month)} потратил на распознавание ` +
        `${input.totals.rub.toFixed(2)} ₽ — месячный лимит ${input.budgetRub} ₽ достигнут ` +
        `(${input.totals.yandexCalls} звонков, ${input.totals.yandexMinutes} мин). ` +
        'Маршрут распознавания не менялся: Яндекс продолжает распознавать. ' +
        'Тратить меньше — в настройках AI портала, карточка «Кто распознаёт звонки».'
    );
}
