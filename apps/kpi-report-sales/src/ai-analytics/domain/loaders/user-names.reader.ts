import { Logger } from '@nestjs/common';
import type { BitrixService } from '@/modules/bitrix';
import {
    BitrixUsersByIdReader,
    type BitrixUserName,
} from '../../../shared/lib/bitrix-users-by-id.reader';
import { normalizeManagerIds } from './managers.loader';

/** «Фамилия Имя»; пусто — null (подпись упадёт на «#id»). */
function displayName(user: BitrixUserName): string | null {
    const name = [user.lastName, user.name]
        .filter(part => Boolean(part.trim()))
        .join(' ');

    return name || null;
}

/**
 * Имена сотрудников «Фамилия Имя» пачкой поверх общего чтеца user.get
 * (`BitrixUsersByIdReader`: `=ID`, вызов на каждые 50 id, без батча). Нужен
 * сводному дайджесту: поштучные user.get по всему ростеру тянули ручной
 * push до таймаута шлюза.
 *
 * Сбой пачки — warn и пропуск её id: подпись упадёт на «#id», рассылка не
 * срывается.
 *
 * НЕ @Injectable: инстанс Bitrix приходит в конструктор на прогон
 * (new UserNamesReader(bitrix)) — правило CLAUDE.md про race condition.
 */
export class UserNamesReader {
    private readonly logger = new Logger(UserNamesReader.name);

    constructor(private readonly bitrix: Pick<BitrixService, 'user'>) {}

    /** bitrix-id строкой → «Фамилия Имя»; без имени id в карту не попадает. */
    async read(userIds: readonly string[]): Promise<Map<string, string>> {
        const users = await new BitrixUsersByIdReader(
            this.bitrix,
            this.logger,
            'Имена сотрудников',
        ).read(normalizeManagerIds(userIds));
        const names = new Map<string, string>();
        for (const user of users) {
            const name = displayName(user);
            if (name) names.set(String(user.id), name);
        }

        return names;
    }
}
