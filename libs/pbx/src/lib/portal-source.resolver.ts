import { Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PORTAL_SOURCE,
    PORTAL_SOURCE_DEFAULT,
    parsePortalSource,
    PortalAppSettingsService,
    type PortalSource,
} from '@lib/portal-lib/store/app-settings';
import { TimedCache } from '@lib/shared';

/** Источник живёт в памяти процесса минуту — как режим авторизации. */
const PORTAL_SOURCE_TTL_MS = 60_000;

/**
 * Откуда брать карту портала — настройка `portal_source`: слепок Laravel или
 * своя сборка из БД. Читается на каждый `PBXService.init`, поэтому держится в
 * памяти минуту: переключение и возврат в админке доезжают за это время.
 * Сбой чтения не ломает init — остаётся прежний источник. Не `@Injectable`,
 * создаётся сервисом PBX, как резолвер режима авторизации.
 */
export class PortalSourceResolver {
    private readonly cache = new TimedCache<PortalSource>(PORTAL_SOURCE_TTL_MS);

    constructor(
        private readonly settings: PortalAppSettingsService | undefined,
        private readonly logger: Logger,
    ) {}

    async resolve(domain: string): Promise<PortalSource> {
        const settings = this.settings;
        if (!settings) return PORTAL_SOURCE_DEFAULT;
        try {
            const source = await this.cache.get(domain, async () =>
                parsePortalSource(
                    (await settings.resolve(domain, EnumPortalAppCode.portal))
                        .portalSource,
                ),
            );
            return source ?? PORTAL_SOURCE_DEFAULT;
        } catch (error) {
            this.logger.warn(
                `[${domain}] источник карты портала не прочитан — ` +
                    `остаётся ${PORTAL_SOURCE_DEFAULT}: ${(error as Error).message}`,
            );
            return PORTAL_SOURCE_DEFAULT;
        }
    }

    /** Портал переведён на свою сборку. */
    async isOwn(domain: string): Promise<boolean> {
        return (await this.resolve(domain)) === PORTAL_SOURCE.own;
    }
}
