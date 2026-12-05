import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@lib/core';
import { bigintConvertToNumber } from '@lib/shared';
import { isSameInternalKey } from '@lib/core/internal-key/internal-key.guard';
import { PortalKeyCryptoService } from '@lib/portal-lib/store/keys/portal-key-crypto.service';
import { OnecPortal } from '../type/onec-payment.type';

/** Портал с расшифрованным ключом обмена 1С. */
interface PortalWithOnecKey extends OnecPortal {
    readonly key: string;
}

/** Сколько держать расшифрованные ключи в памяти: ключ меняют редко. */
const CACHE_TTL_MS = 60_000;

/**
 * Портал по ключу обмена 1С (`portals.onecKey`, ключи портала в админке).
 *
 * Ключи шифруются со случайным IV, поэтому найти портал запросом по ключу
 * нельзя: берутся порталы, у которых ключ задан, ключи расшифровываются и
 * сравниваются без утечки по времени. Таких порталов единицы, список живёт в
 * памяти минуту. У каждого портала своя 1С и свой ключ, домен 1С не передаёт.
 */
@Injectable()
export class OnecPortalResolverService {
    private readonly logger = new Logger(OnecPortalResolverService.name);
    private cache: { portals: PortalWithOnecKey[]; expiresAt: number } | null =
        null;

    constructor(
        private readonly prisma: PrismaService,
        private readonly crypto: PortalKeyCryptoService,
    ) {}

    /** Портал ключа; null — ключ пуст или ни к одному порталу не подходит. */
    async resolve(token: string): Promise<OnecPortal | null> {
        const provided = token.trim();
        if (!provided) {
            return null;
        }
        const portals = await this.portalsWithKey();
        const portal = portals.find(item =>
            isSameInternalKey(provided, item.key),
        );
        return portal
            ? { portalId: portal.portalId, domain: portal.domain }
            : null;
    }

    private async portalsWithKey(): Promise<PortalWithOnecKey[]> {
        if (this.cache && this.cache.expiresAt > Date.now()) {
            return this.cache.portals;
        }
        const rows = await this.prisma.portal.findMany({
            where: { onecKey: { not: null } },
            select: { id: true, domain: true, onecKey: true },
        });
        const portals = rows.flatMap((row): PortalWithOnecKey[] => {
            const key = this.decrypt(row.onecKey, row.domain);
            return key && row.domain
                ? [
                      {
                          portalId: bigintConvertToNumber(row.id),
                          domain: row.domain,
                          key,
                      },
                  ]
                : [];
        });
        this.cache = { portals, expiresAt: Date.now() + CACHE_TTL_MS };
        return portals;
    }

    /** Ключ, который не расшифровался (сменили секрет сервера), пропускается. */
    private decrypt(
        value: string | null,
        domain: string | null,
    ): string | null {
        if (!value) {
            return null;
        }
        try {
            return this.crypto.decrypt(value).trim() || null;
        } catch (error) {
            this.logger.warn(
                `${domain ?? '?'}: ключ обмена 1С не расшифрован: ${error instanceof Error ? error.message : String(error)}`,
            );
            return null;
        }
    }
}
