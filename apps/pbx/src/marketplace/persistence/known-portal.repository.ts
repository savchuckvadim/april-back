import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/core';
import { marketplace_installs } from 'generated/prisma';

export interface FindKnownPortalQuery {
    memberId: string;
    host: string;
    appCode: string;
}

/** Что мы уже знаем о портале, от имени которого пришёл запрос. */
export interface KnownPortal {
    id: bigint;
    domain: string | null;
    memberId: string | null;
    /** Действующая установка приложения; null — её нет или она удалена. */
    install: marketplace_installs | null;
}

/**
 * Портал и его установка ДО проверки запроса — только чтение. Писать в эти
 * таблицы вправе MarketplaceInstallRepository, и только после проверки.
 */
@Injectable()
export class KnownPortalRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** member_id важнее домена: он у портала не меняется. */
    async find(query: FindKnownPortalQuery): Promise<KnownPortal | null> {
        const include = {
            marketplace_installs: {
                where: { app_code: query.appCode, uninstalled_at: null },
                take: 1,
            },
        };
        const portal =
            (await this.prisma.portal.findFirst({
                where: { member_id: query.memberId },
                include,
            })) ??
            (await this.prisma.portal.findFirst({
                where: { domain: query.host },
                include,
            }));
        if (!portal) return null;
        return {
            id: portal.id,
            domain: portal.domain,
            memberId: portal.member_id,
            install: portal.marketplace_installs[0] ?? null,
        };
    }
}
