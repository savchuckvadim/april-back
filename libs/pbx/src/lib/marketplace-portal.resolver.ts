import { Logger } from '@nestjs/common';
import { PortalService } from '@lib/portal-lib/portal/portal.service';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { TimedCache } from '@lib/shared';
import { fillPortalGapsFromInternal } from './portal-gap-fill';
import { PortalSourceResolver } from './portal-source.resolver';

/**
 * Сколько помним, что внешнего слепка у домена нет (портал создан установкой
 * приложения, в online-API его нет): иначе каждый init стучался бы туда зря.
 */
const NO_EXTERNAL_TTL_MS = 10 * 60_000;

/**
 * Модель портала для OAuth-пути (токен приложения вместо вебхука).
 *
 * Раньше OAuth-путь отдавал пустой портал (без стадий, полей и вебхука) —
 * так было можно, пока через приложение ходили только порталы, созданные
 * установкой. Действующий портал, переведённый на OAuth, должен видеть ту
 * же модель, что и на вебхуке, иначе кроны и хуки молча теряют стадии и
 * поля. Порядок:
 *  1. внешний слепок + локальная сборка — ровно как на пути вебхука;
 *  2. внешнего нет или портал переведён на свою сборку (`portal_source`) —
 *     локальная сборка из БД;
 *  3. нет и её — пустой портал с id из локальной таблицы (как раньше).
 * Не `@Injectable` — создаётся сервисом PBX, как резолвер режима.
 */
export class MarketplacePortalResolver {
    private readonly noExternal = new TimedCache<true>(NO_EXTERNAL_TTL_MS);

    constructor(
        private readonly portals: PortalService,
        private readonly sources: PortalSourceResolver,
        private readonly logger: Logger,
    ) {}

    async resolve(
        domain: string,
        internal: IPortal | undefined,
        portalId: number | undefined,
    ): Promise<IPortal> {
        const external = await this.external(domain, internal);
        if (external) {
            return fillPortalGapsFromInternal(external, internal).portal;
        }
        if (internal) {
            return { ...internal, domain, id: portalId ?? internal.id };
        }
        return emptyMarketplacePortal(domain, portalId);
    }

    private async external(
        domain: string,
        internal: IPortal | undefined,
    ): Promise<IPortal | undefined> {
        if (this.noExternal.peek(domain)) return undefined;
        if (internal && (await this.sources.isOwn(domain))) return undefined;
        try {
            return await this.portals.getPortalByDomain(domain);
        } catch (error) {
            this.noExternal.set(domain, true);
            this.logger.warn(
                `[portal] ${domain}: внешнего слепка нет (${
                    error instanceof Error ? error.message : String(error)
                }) — OAuth-путь берёт локальную сборку`,
            );
            return undefined;
        }
    }
}

/**
 * Пустой портал: только домен и id локальной таблицы portals (нужен
 * зеркалам PortalDB). Вебхука нет — ходить можно только токеном.
 */
export function emptyMarketplacePortal(
    domain: string,
    portalId?: number,
): IPortal {
    return {
        domain,
        id: portalId,
        apiKey: '',
        key: '',
        C_REST_WEB_HOOK_URL: '',
        C_REST_CLIENT_SECRET: '',
        C_REST_CLIENT_ID: '',
        deals: [],
        measures: [],
    };
}
