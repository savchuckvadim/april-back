/**
 * Id пользователя Битрикса из сессии портала (`request.user.bitrixUserId`):
 * целое положительное число или null. Тело запроса автора не задаёт.
 */
export const positiveUserId = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};
