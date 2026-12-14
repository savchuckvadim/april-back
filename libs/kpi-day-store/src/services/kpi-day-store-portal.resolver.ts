import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@lib/core/prisma';

/** Домен портала → id строки portals (ключ всех таблиц хранилища). */
@Injectable()
export class KpiDayStorePortalResolver {
    constructor(private readonly prisma: PrismaService) {}

    /** id портала по домену; нет портала — 404 с понятным текстом. */
    async requirePortalId(domain: string): Promise<bigint> {
        const portal = await this.prisma.portal.findFirst({
            where: { domain },
            select: { id: true },
        });
        if (!portal) {
            throw new NotFoundException(`Портал не найден по домену ${domain}`);
        }
        return portal.id;
    }
}
