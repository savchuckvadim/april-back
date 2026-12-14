import { Injectable, Logger } from '@nestjs/common';
import { PortalService } from '@lib/portal-lib/portal/portal.service';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import {
    isBitrixWebhookKey,
    maskBitrixWebhook,
} from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import {
    BitrixWebhookOwner,
    BitrixWebhookProbe,
} from '../../portals/bitrix-webhook.probe';
import {
    WEBHOOK_CHECK_MESSAGES,
    WebhookCheckStatus,
    WebhookLegacyMatch,
} from './portal-webhook-check.constants';

/** Портал, чей вебхук проверяют. */
export interface WebhookCheckTarget {
    portalId: number;
    domain: string;
}

export interface WebhookCheck {
    status: WebhookCheckStatus;
    message: string;
    /** Вебхук `nestKey` со скрытым кодом. */
    masked: string | null;
    /** Чей вебхук — только если Битрикс24 его принял. */
    owner: BitrixWebhookOwner | null;
    /** Сравнение с ключом из Laravel (уходящий источник). */
    legacy: WebhookLegacyMatch;
}

/**
 * Проверка вебхука портала из админки: `nestKey` задан, похож на вебхук,
 * Битрикс24 его принимает (пробный `profile`), и совпадает ли он с
 * Laravel-ключом. С 14.12.2026 бэкенд ходит `nestKey`-вебхуком, если тот
 * задан, — проверка показывает, где после выкладки что-то поменяется.
 */
@Injectable()
export class PortalWebhookCheckService {
    private readonly logger = new Logger(PortalWebhookCheckService.name);

    constructor(
        private readonly keys: PortalKeysService,
        private readonly probe: BitrixWebhookProbe,
        private readonly portals: PortalService,
    ) {}

    async check(target: WebhookCheckTarget): Promise<WebhookCheck> {
        const [nestKey, legacyKey] = await Promise.all([
            this.keys.get(target.portalId, 'nestKey'),
            this.legacyKey(target.domain),
        ]);
        const result = (
            status: WebhookCheckStatus,
            owner: BitrixWebhookOwner | null = null,
        ): WebhookCheck => ({
            status,
            message: WEBHOOK_CHECK_MESSAGES[status],
            masked: maskBitrixWebhook(nestKey),
            owner,
            legacy: compareLegacy(nestKey, legacyKey),
        });

        if (!nestKey) return result('not_set');
        if (!isBitrixWebhookKey(nestKey)) return result('not_webhook');
        try {
            const owner = await this.probe.probe(target.domain, nestKey.trim());
            return result(owner.isAdmin ? 'ok' : 'not_admin', owner);
        } catch (error) {
            this.logger.warn(
                `Portal ${target.domain}: nestKey-вебхук не принят — ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return result('rejected');
        }
    }

    /** Ключ из Laravel; `undefined` — Laravel не ответил. */
    private async legacyKey(
        domain: string,
    ): Promise<string | null | undefined> {
        try {
            const portal = await this.portals.getPortalByDomain(domain);
            return portal.key || null;
        } catch {
            return undefined;
        }
    }
}

function compareLegacy(
    nestKey: string | null,
    legacyKey: string | null | undefined,
): WebhookLegacyMatch {
    if (legacyKey === undefined) return 'unknown';
    if (!legacyKey) return 'missing';
    if (!nestKey) return 'different';
    return normalize(nestKey) === normalize(legacyKey) ? 'same' : 'different';
}

const normalize = (key: string): string =>
    key.trim().replace(/^\/+/, '').replace(/\/+$/, '');
