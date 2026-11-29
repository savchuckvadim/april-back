/**
 * Единая ставка НДС документов конструктора: 5% (общая сумма уже включает
 * налог). Договор, счёт и КП считают налог одной формулой, поэтому ставка
 * лежит в одном месте.
 */
export const TAX_RATE_PERCENT = 5;

/** Ставка текстом для документов: «5%». */
export const TAX_RATE_LABEL = `${TAX_RATE_PERCENT}%`;

/**
 * Налог, уже входящий в сумму с НДС: сумма × 5 / 105, до копеек. Такой же
 * расчёт стоял в итогах и строках товаров — формула не менялась, только
 * вынесена.
 */
export const taxIncludedIn = (grossSum: number): number =>
    Number(
        (
            (Number(grossSum) * TAX_RATE_PERCENT) /
            (100 + TAX_RATE_PERCENT)
        ).toFixed(2),
    );
