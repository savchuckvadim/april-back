import type { Logger } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import { BitrixUsersByIdReader } from '../../shared/lib/bitrix-users-by-id.reader';

/**
 * Имена сотрудников вне отделов продаж (уволенные, переведённые) для
 * строк листа поверх общего чтеца user.get (`BitrixUsersByIdReader`:
 * `=ID`, вызов на каждые 50 id, без батча). Сбой пачки — warn, сотрудник
 * остаётся без имени (подпись по id).
 * НЕ Injectable: инстанс Битрикса — параметр (CLAUDE.md, race condition).
 */
export class KpiSheetUserNamesReader {
    constructor(
        private readonly bitrix: Pick<BitrixService, 'user'>,
        private readonly logger: Pick<Logger, 'warn'>,
    ) {}

    async users(userIds: readonly number[]): Promise<Map<number, BXUserDto>> {
        const read = await new BitrixUsersByIdReader(
            this.bitrix,
            this.logger,
            `${KPI_SHEET_LOG_TAG} имена сотрудников`,
        ).read(userIds);
        return new Map(
            read.map(user => [
                user.id,
                {
                    ID: String(user.id),
                    NAME: user.name,
                    LAST_NAME: user.lastName,
                },
            ]),
        );
    }
}
