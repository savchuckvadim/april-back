import type { Logger } from '@nestjs/common';
import { bitrixErrorText } from '@lib/bitrix';

/**
 * Шаги после записи сервисной сделки. Сделка уже есть, поэтому сбой шага её
 * не отменяет: причина уходит в лог и в ответ, менеджер доделает вручную.
 * Ошибка вместо ответа подтолкнула бы его передать сделку второй раз.
 */
export class HandoverSteps {
    readonly warnings: string[] = [];

    constructor(
        private readonly logger: Logger,
        /** Портал и сделка: начало строки лога. */
        private readonly where: string,
    ) {}

    /** Результат шага; шаг упал — undefined и строка в `warnings`. */
    async run<T>(
        /** Что не получилось, если шаг упадёт: «Товары не скопированы». */
        failure: string,
        action: () => Promise<T>,
    ): Promise<T | undefined> {
        try {
            return await action();
        } catch (error) {
            this.warn(`${failure}: ${bitrixErrorText(error)}`);
            return undefined;
        }
    }

    warn(text: string): void {
        this.logger.warn(`${this.where}: ${text}`);
        this.note(text);
    }

    /** Замечание, которое сервис шага уже записал в лог сам; повтор не нужен. */
    note(text: string): void {
        if (!this.warnings.includes(text)) this.warnings.push(text);
    }
}
