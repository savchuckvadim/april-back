import type { Logger } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import type { IBXUser } from '@/modules/bitrix/domain/interfaces/bitrix.interface';
import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';

/** Страница user.get: столько пользователей метод отдаёт за вызов. */
const USER_GET_PAGE_SIZE = 50;
const USER_NAME_SELECT = ['ID', 'NAME', 'LAST_NAME'];

/**
 * Имена сотрудников вне отделов продаж (уволенные, переведённые) для
 * строк листа: user.get по списку id (`=ID`) — вызов на каждые 50 id,
 * пачки по очереди, без батча (общий буфер команд инстанса не задевается).
 * Сбой пачки — warn, сотрудник остаётся без имени (подпись по id).
 * НЕ Injectable: инстанс Битрикса — параметр (CLAUDE.md, race condition).
 */
export class KpiSheetUserNamesReader {
    constructor(
        private readonly bitrix: Pick<BitrixService, 'user'>,
        private readonly logger: Pick<Logger, 'warn'>,
    ) {}

    async users(userIds: readonly number[]): Promise<Map<number, BXUserDto>> {
        const users = new Map<number, BXUserDto>();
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
                    const id = Number(user.ID);
                    users.set(id, {
                        ID: String(id),
                        NAME: user.NAME ?? '',
                        LAST_NAME: user.LAST_NAME ?? '',
                    });
                }
            } catch (error) {
                this.logger.warn(
                    `${KPI_SHEET_LOG_TAG} имена сотрудников ${chunk.join(', ')} не прочитаны: ${(error as Error).message}`,
                );
            }
        }
        return users;
    }
}
