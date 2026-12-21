import { Injectable, Logger } from '@nestjs/common';
import { AppCacheService } from '@lib/app-cache';
import { PBXService } from '@lib/pbx';

/** id сотрудника Битрикса → «Имя Фамилия». */
export type OnecManagerNames = Record<number, string>;

const CACHE_APP = 'onec-catalog';
const CACHE_KEY = 'manager-names';
/** Сутки: состав и имена сотрудников меняются редко, страница не должна ходить в портал на каждое открытие. */
const CACHE_TTL_SEC = 24 * 60 * 60;

/**
 * Имена менеджеров для страницы «Соответствия 1С» из сотрудников портала.
 *
 * Одним запросом `user.get` по списку id; найденные имена лежат в кэше
 * домена на сутки, к порталу идут только за недостающими. Портал
 * недоступен или кэш сломан: возвращаем то, что есть (возможно, пусто) —
 * страница работает на именах из слепков счетов.
 */
@Injectable()
export class OnecManagerNamesService {
    private readonly logger = new Logger(OnecManagerNamesService.name);

    constructor(
        private readonly appCache: AppCacheService,
        private readonly pbx: PBXService,
    ) {}

    async resolve(
        domain: string,
        userIds: number[],
    ): Promise<OnecManagerNames> {
        const unique = [...new Set(userIds.filter(id => id > 0))];
        if (!unique.length) return {};

        const ref = { app: CACHE_APP, domain, key: CACHE_KEY };
        const cached = await this.appCache
            .get<OnecManagerNames>(ref)
            .catch(() => null);
        const known: OnecManagerNames = cached ?? {};
        const missing = unique.filter(id => !known[id]);
        if (!missing.length) return known;

        try {
            const { bitrix } = await this.pbx.init(domain);
            const response = await bitrix.user.get({ ID: missing } as never, [
                'ID',
                'NAME',
                'LAST_NAME',
            ]);
            const merged: OnecManagerNames = { ...known };
            for (const row of Array.isArray(response?.result)
                ? response.result
                : []) {
                const id = Number(row?.ID);
                const name = [row?.NAME, row?.LAST_NAME]
                    .map(part => String(part ?? '').trim())
                    .filter(Boolean)
                    .join(' ');
                if (id > 0 && name) merged[id] = name;
            }
            await this.appCache
                .setVolatile({
                    ...ref,
                    data: merged,
                    ttlSeconds: CACHE_TTL_SEC,
                })
                .catch(() => undefined);
            return merged;
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `${domain}: имена менеджеров из портала не прочитаны (${reason})`,
            );
            return known;
        }
    }
}
