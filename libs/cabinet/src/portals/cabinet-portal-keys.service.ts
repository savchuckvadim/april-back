import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { parseBitrixWebhook } from '@lib/portal-lib/store/keys/portal-webhook-key.util';
import {
    BitrixServiceFactory,
    BxAuthType,
} from '@/modules/bitrix/bitrix-service.factory';

/** Ключ VibeCode: без пробелов, разумной длины. */
const VIBE_KEY_RE = /^\S{10,300}$/;

/** Портал, чьи ключи меняют. */
export interface PortalKeysTarget {
    portalId: number;
    domain: string;
}

export interface PortalKeysInput {
    webhook?: string;
    vibeKey?: string;
}

export interface PortalWebhookState {
    set: boolean;
    masked: string | null;
}

export interface PortalVibeKeyState {
    set: boolean;
}

export interface PortalKeysState {
    webhook: PortalWebhookState;
    vibeKey: PortalVibeKeyState;
}

/**
 * Ключи портала, которые клиент вносит сам во фрейме (решение владельца
 * 14.12.2026): вебхук Битрикс24 (`nestKey` — источник вебхука для бэкенда)
 * и ключ VibeCode (`vibeKey`). Значения хранятся зашифрованными и обратно
 * не отдаются — только «задан» и хвост вебхука.
 */
@Injectable()
export class CabinetPortalKeysService {
    private readonly logger = new Logger(CabinetPortalKeysService.name);

    constructor(
        private readonly keys: PortalKeysService,
        private readonly bitrixFactory: BitrixServiceFactory,
    ) {}

    async state(target: PortalKeysTarget): Promise<PortalKeysState> {
        const [webhook, vibeKey] = await Promise.all([
            this.keys.get(target.portalId, 'nestKey'),
            this.keys.get(target.portalId, 'vibeKey'),
        ]);
        return {
            webhook: { set: Boolean(webhook), masked: maskWebhook(webhook) },
            vibeKey: { set: Boolean(vibeKey) },
        };
    }

    /**
     * @throws BadRequestException — нечего сохранять, вебхук не того вида,
     *   чужого портала или Битрикс24 его не принял; ключ VibeCode пустой
     */
    async save(
        target: PortalKeysTarget,
        input: PortalKeysInput,
    ): Promise<PortalKeysState> {
        const webhook = input.webhook?.trim();
        const vibeKey = input.vibeKey?.trim();
        if (!webhook && !vibeKey) {
            throw new BadRequestException('Укажите вебхук или ключ VibeCode');
        }
        if (vibeKey && !VIBE_KEY_RE.test(vibeKey)) {
            throw new BadRequestException(
                'Ключ VibeCode пустой или с пробелами — скопируйте его заново',
            );
        }
        const webhookKey = webhook
            ? await this.verifiedWebhook(webhook, target.domain)
            : null;

        if (webhookKey) {
            await this.keys.set(target.portalId, 'nestKey', webhookKey);
        }
        if (vibeKey) {
            await this.keys.set(target.portalId, 'vibeKey', vibeKey);
        }
        this.logger.log(
            `Portal ${target.domain}: ключи из кабинета — ${[
                webhookKey && 'вебхук',
                vibeKey && 'VibeCode',
            ]
                .filter(Boolean)
                .join(', ')}`,
        );
        return this.state(target);
    }

    /** Разбор и пробный вызов `profile` этим вебхуком. */
    private async verifiedWebhook(
        input: string,
        domain: string,
    ): Promise<string> {
        const parsed = parseBitrixWebhook(input, domain);
        if (!parsed.ok) throw new BadRequestException(parsed.reason);
        try {
            const bitrix = await this.bitrixFactory.create(
                { domain, key: parsed.key },
                BxAuthType.HOOK,
            );
            await bitrix.api.call('profile', {});
        } catch (error) {
            this.logger.warn(
                `Portal ${domain}: вебхук не прошёл проверку — ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            throw new BadRequestException(
                'Битрикс24 не принял вебхук: проверьте, что он не удалён и создан на этом портале',
            );
        }
        return parsed.key;
    }
}

/** `rest/1/abcdef123` → `rest/1/…f123`: видно, какой вебхук, но не сам ключ. */
function maskWebhook(value: string | null): string | null {
    if (!value) return null;
    const match = /^rest\/(\d+)\/(.+)$/.exec(value);
    if (!match) return '…';
    return `rest/${match[1]}/…${match[2].slice(-4)}`;
}
