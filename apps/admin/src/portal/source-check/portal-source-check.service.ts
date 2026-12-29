import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BackendPortalBuilderService } from '@lib/portal-lib/builder';
import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    isBitrixWebhookKey,
    isSameBitrixWebhook,
} from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import { PortalOuterService } from '@lib/portal-lib/store/outer/portal-outer.service';
import { PortalRepository } from '@lib/portal-lib/store/portal.repository';
import { getErrorString } from '@lib/shared';
import { diffPortalMaps } from './lib/diff-portal-maps.util';
import {
    PORTAL_SOURCE_CHECK_MESSAGES,
    PORTAL_SOURCE_DIFFERENCES_LIMIT,
} from './portal-source-check.constants';
import type {
    PortalSourceCheck,
    PortalSourceVerdict,
    PortalWebhookMatch,
} from './portal-source-check.types';

interface PortalRef {
    portalId: number;
    domain: string;
}

/**
 * Сверка двух карт портала — слепка Laravel и своей сборки из БД — перед тем,
 * как перевести портал на свою (настройка `portal_source`).
 *
 * Только чтение: слепок запрашивается мимо кэша и в кэш не кладётся, портал
 * и настройки не меняются. Сами вебхуки в ответ не попадают.
 */
@Injectable()
export class PortalSourceCheckService {
    private readonly logger = new Logger(PortalSourceCheckService.name);

    constructor(
        private readonly portals: PortalRepository,
        private readonly laravel: PortalOuterService,
        private readonly builder: BackendPortalBuilderService,
    ) {}

    async checkOne(portalId: number): Promise<PortalSourceCheck> {
        const domain = (await this.portals.findById(portalId))?.domain;
        if (!domain) {
            throw new NotFoundException('Портал не найден или без домена');
        }
        return this.check({ portalId, domain });
    }

    /** Все порталы по очереди: каждый слепок весит больше мегабайта. */
    async checkAll(): Promise<PortalSourceCheck[]> {
        const results: PortalSourceCheck[] = [];
        for (const portal of (await this.portals.findMany()) ?? []) {
            if (!portal.domain) continue;
            results.push(
                await this.check({
                    portalId: Number(portal.id),
                    domain: portal.domain,
                }),
            );
        }
        return results;
    }

    private async check(ref: PortalRef): Promise<PortalSourceCheck> {
        const [laravel, own] = await Promise.all([
            this.load(ref, 'Laravel', () =>
                this.laravel.getByDomain(ref.domain),
            ),
            this.load(ref, 'своя сборка', () =>
                this.builder.buildByDomain(ref.domain),
            ),
        ]);
        if (!own) return this.failed(ref, 'own_failed');
        const ownReady = isBitrixWebhookKey(own.key);
        if (!laravel) return this.failed(ref, 'laravel_failed', ownReady);

        const { compared, differences } = diffPortalMaps(laravel, own);
        const verdict: PortalSourceVerdict = !ownReady
            ? 'no_webhook'
            : differences.length
              ? 'differs'
              : 'ready';
        return {
            ...ref,
            verdict,
            message: PORTAL_SOURCE_CHECK_MESSAGES[verdict],
            ownReady,
            webhook: matchWebhooks(laravel.key, own.key),
            structureWebhook: matchWebhooks(
                laravel.C_REST_WEB_HOOK_URL,
                own.C_REST_WEB_HOOK_URL,
            ),
            compared,
            differencesTotal: differences.length,
            differences: differences.slice(0, PORTAL_SOURCE_DIFFERENCES_LIMIT),
        };
    }

    private async load(
        ref: PortalRef,
        what: string,
        read: () => Promise<unknown>,
    ): Promise<IPortal | undefined> {
        try {
            return (await read()) as IPortal;
        } catch (error) {
            this.logger.warn(
                `[${ref.domain}] сверка карт: ${what} — ${getErrorString(error)}`,
            );
            return undefined;
        }
    }

    private failed(
        ref: PortalRef,
        verdict: PortalSourceVerdict,
        ownReady = false,
    ): PortalSourceCheck {
        return {
            ...ref,
            verdict,
            message: PORTAL_SOURCE_CHECK_MESSAGES[verdict],
            ownReady,
            webhook: null,
            structureWebhook: null,
            compared: 0,
            differencesTotal: 0,
            differences: [],
        };
    }
}

function matchWebhooks(
    laravel: string | null | undefined,
    own: string | null | undefined,
): PortalWebhookMatch {
    if (!own) return 'missing_own';
    if (!laravel) return 'missing_laravel';
    return isSameBitrixWebhook(laravel, own) ? 'same' : 'different';
}
