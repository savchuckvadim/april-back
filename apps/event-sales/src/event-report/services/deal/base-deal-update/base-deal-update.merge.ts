import { BaseDealUpdate } from './base-deal-update.types';

/**
 * Обновления сделок отчёта → по одному на сделку, в порядке появления.
 *
 * Сделка-владелец (отчёт из сделки без компании) и основная сделка часто
 * одна и та же: раньше это были две команды одной пачки, и поля второй
 * (основной — стадия, ответственный) ложились поверх первой. Слияние
 * сохраняет тот же порядок: позднее обновление сильнее, анкета — по ключу.
 */
export const mergeBaseDealUpdates = (
    updates: ReadonlyArray<BaseDealUpdate | null | undefined>,
): BaseDealUpdate[] => {
    const byDeal = new Map<number, BaseDealUpdate>();
    for (const update of updates) {
        if (!update) continue;
        const previous = byDeal.get(update.dealId);
        byDeal.set(
            update.dealId,
            previous
                ? {
                      dealId: update.dealId,
                      fields: { ...previous.fields, ...update.fields },
                      survey: [
                          ...previous.survey.filter(
                              field =>
                                  !update.survey.some(
                                      next => next.key === field.key,
                                  ),
                          ),
                          ...update.survey,
                      ],
                  }
                : update,
        );
    }
    return [...byDeal.values()];
};
