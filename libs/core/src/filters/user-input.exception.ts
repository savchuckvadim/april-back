import { BadRequestException } from '@nestjs/common';

/**
 * Ошибка ВВОДА человека (владелец вписал битый JSON настройки и т. п.), а не
 * сбой и не нарушение контракта DTO.
 *
 * Глобальный фильтр отдаёт такую ошибку как есть — исходный `message` и
 * поля `details` (например, `setting` — код настройки, чтобы админка
 * показала ошибку под полем) — и НЕ шлёт тревогу в Telegram: чинить тут
 * нечего, человек исправит значение сам.
 */
export class UserInputException extends BadRequestException {
    constructor(
        message: string,
        /** Плоские поля для ответа: по ним клиент привязывает ошибку к месту. */
        readonly details: Readonly<Record<string, string>> = {},
    ) {
        super({ ...details, message });
    }
}
