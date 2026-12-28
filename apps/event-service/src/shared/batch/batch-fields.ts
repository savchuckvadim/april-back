import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';

/** Значение поля карточки в команде пачки. */
export type BatchFieldValue = string | number | string[];

const toBatchValue = (value: BatchFieldValue): BatchFieldValue => {
    if (typeof value === 'number') return value;
    return Array.isArray(value)
        ? value.map(toBatchSafeText)
        : toBatchSafeText(value);
};

/** Поля карточки для команды пачки: тексты экранируются, числа — как есть. */
export const toBatchFields = (
    fields: Readonly<Record<string, BatchFieldValue>>,
): Record<string, BatchFieldValue> =>
    Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [
            name,
            toBatchValue(value),
        ]),
    );
