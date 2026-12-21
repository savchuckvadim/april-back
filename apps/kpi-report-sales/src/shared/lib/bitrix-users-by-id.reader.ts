import type { Logger } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import type { IBXUser } from '@/modules/bitrix/domain/interfaces/bitrix.interface';

/** Страница user.get: столько пользователей метод отдаёт за один вызов. */
const USER_GET_PAGE_SIZE = 50;

/** Поля пользователя, нужные подписи. */
const USER_NAME_SELECT = ['ID', 'NAME', 'LAST_NAME'];

/** Сотрудник из user.get: id числом, имя и фамилия как есть (нет — ''). */
export interface BitrixUserName {
    id: number;
    name: string;
    lastName: string;
}

/**
 * Общее ядро чтения сотрудников по id (ревью 21.12, rows#5): user.get с
 * фильтром по списку id (`=ID`) — один вызов на каждые 50 id (страница
 * метода), пачки по очереди. Batch-буфер инстанса не используется —
 * обычные вызовы, общий на домен буфер команд не задевается.
 *
 * Сбой пачки — warn (`label` — начало строки журнала) и пропуск её id: у
 * вызывающего своя подпись по id. Вид результата (карта подписей,
 * BXUserDto) — у вызывающих.
 *
 * НЕ @Injectable: инстанс Bitrix приходит в конструктор на прогон —
 * правило CLAUDE.md про race condition.
 */
export class BitrixUsersByIdReader {
    constructor(
        private readonly bitrix: Pick<BitrixService, 'user'>,
        private readonly logger: Pick<Logger, 'warn'>,
        private readonly label: string,
    ) {}

    /** Сотрудники по id (порядок и повторы — как пришло от вызывающего). */
    async read(userIds: readonly number[]): Promise<BitrixUserName[]> {
        const users: BitrixUserName[] = [];
        for (
            let start = 0;
            start < userIds.length;
            start += USER_GET_PAGE_SIZE
        ) {
            const chunk = userIds.slice(start, start + USER_GET_PAGE_SIZE);
            try {
                const response = await this.bitrix.user.get(
                    { '=ID': chunk.map(String) } as Partial<IBXUser>,
                    USER_NAME_SELECT,
                );
                for (const user of response?.result ?? []) {
                    users.push({
                        id: Number(user.ID),
                        name: user.NAME ?? '',
                        lastName: user.LAST_NAME ?? '',
                    });
                }
            } catch (error) {
                this.logger.warn(
                    `${this.label} ${chunk.join(', ')} не прочитаны: ${(error as Error).message}`,
                );
            }
        }
        return users;
    }
}
