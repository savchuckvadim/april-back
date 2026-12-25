import { HttpException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';

/** Отказы, которые человек исправляет сам: 400, 403, 409. */
const FIXABLE_STATUSES: ReadonlySet<number> = new Set([400, 403, 409]);

/**
 * Отказ общих сервисов кабинета (учётка другой организации, портал без
 * клиента) — ошибкой ввода: экран показывает её текст как есть. Остальное
 * (сбой базы, «не найдено») идёт дальше без изменений.
 */
export async function asUserInput<T>(action: Promise<T>): Promise<T> {
    try {
        return await action;
    } catch (error) {
        if (
            error instanceof HttpException &&
            !(error instanceof UserInputException) &&
            FIXABLE_STATUSES.has(error.getStatus())
        ) {
            throw new UserInputException(error.message);
        }
        throw error;
    }
}
