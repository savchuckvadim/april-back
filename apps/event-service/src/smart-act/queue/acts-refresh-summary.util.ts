import { ActsRefreshResult } from '../usecases/act-n-product-handler.use-case';

/** Сводка пересчёта актов по всему порталу для Telegram. */
export const formatActsRefresh = (
    domain: string,
    { plans, shifted, tasks }: ActsRefreshResult,
): string => {
    const incomplete = plans.filter(({ actions }) =>
        actions.some(({ type }) => type === 'notify_responsible_missing_data'),
    ).length;
    return [
        `🧾 Пересчёт актов: ${domain}`,
        `Проверено сделок: ${plans.length}`,
        ...(incomplete ? [`Без дат договора или товаров: ${incomplete}`] : []),
        ...(shifted ? [`Начало договора сдвинуто на месяц: ${shifted}`] : []),
        `Поставлено задач ответственным: ${tasks}`,
    ].join('\n');
};
