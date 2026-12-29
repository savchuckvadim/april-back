import { Logger } from '@nestjs/common';
import { PortalService } from '@lib/portal-lib/portal/portal.service';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { isBitrixWebhookKey } from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import { getErrorString, TimedCache } from '@lib/shared';
import { fillPortalGapsFromInternal } from './portal-gap-fill';
import { PortalSourceResolver } from './portal-source.resolver';

/**
 * Сколько помним, что Laravel не ответил: иначе при его простое каждый init
 * ждал бы таймаут запроса, а их десятки на одно открытие сделки.
 */
const LARAVEL_DOWN_TTL_MS = 60_000;

/** Как часто напоминать в журнале о портале, который не готов к своей сборке. */
const NOT_READY_LOG_TTL_MS = 10 * 60_000;

/**
 * Карта портала для пути вебхука: слепок Laravel или своя сборка из БД.
 *
 * Источник выбирает настройка портала `portal_source`. Своя сборка годится,
 * только если в `nestKey` лежит вебхук: без него ходить в Битрикс24 нечем.
 *
 *  - `laravel` (по умолчанию) — слепок Laravel, пробелы из своей сборки. Если
 *    Laravel не ответил, а своя сборка годится, работаем на ней: раньше такой
 *    сбой ронял каждый запрос портала;
 *  - `own` — своя сборка, Laravel не вызывается. Не годится — слепок Laravel
 *    и напоминание в журнале.
 *
 * Карта на входе и на выходе общая для всех вызовов, здесь её только читают.
 * Не `@Injectable` — создаётся сервисом PBX, как остальные резолверы.
 */
export class PortalSnapshotResolver {
    private readonly laravelDown = new TimedCache<true>(LARAVEL_DOWN_TTL_MS);
    private readonly notReadyLogged = new TimedCache<true>(
        NOT_READY_LOG_TTL_MS,
    );

    constructor(
        private readonly portals: PortalService,
        private readonly sources: PortalSourceResolver,
        private readonly logger: Logger,
    ) {}

    async resolve(
        domain: string,
        internal: IPortal | undefined,
    ): Promise<IPortal> {
        const own = isBitrixWebhookKey(internal?.key) ? internal : undefined;

        if (await this.sources.isOwn(domain)) {
            if (own) return own;
            this.warnNotReady(domain, internal);
        }
        if (own && this.laravelDown.peek(domain)) return own;

        try {
            return this.withGapsFilled(
                domain,
                await this.portals.getSharedPortal(domain),
                internal,
            );
        } catch (error) {
            if (!own) throw error;
            this.laravelDown.set(domain, true);
            this.logger.warn(
                `[portal] ${domain}: слепок Laravel не получен (${getErrorString(error)}) — работаем на своей сборке из БД`,
            );
            return own;
        }
    }

    /**
     * Перечитать слепок Laravel. У портала на своей сборке перечитывать
     * нечего, а неудача не роняет вызов: чем заменить слепок, решит resolve.
     */
    async refresh(domain: string): Promise<void> {
        if (await this.sources.isOwn(domain)) return;
        try {
            await this.portals.refreshByDomain(domain);
        } catch (error) {
            this.logger.warn(
                `[portal] ${domain}: слепок Laravel не обновлён (${getErrorString(error)})`,
            );
        }
    }

    /** Внешний слепок бывает неполным — правило в fillPortalGapsFromInternal. */
    private withGapsFilled(
        domain: string,
        external: IPortal,
        internal: IPortal | undefined,
    ): IPortal {
        const { portal, filled } = fillPortalGapsFromInternal(
            external,
            internal,
        );
        if (filled.length) {
            this.logger.log(
                `[portal] ${domain}: внешний слепок неполон (${filled.join(', ')}) — данные взяты из локальной сборки (БД)`,
            );
        }
        return portal;
    }

    private warnNotReady(domain: string, internal: IPortal | undefined): void {
        if (this.notReadyLogged.peek(domain)) return;
        this.notReadyLogged.set(domain, true);
        this.logger.warn(
            `[portal] ${domain}: выбрана своя сборка, но ${
                internal ? 'в nestKey нет вебхука' : 'собрать её не удалось'
            } — берём слепок Laravel`,
        );
    }
}
