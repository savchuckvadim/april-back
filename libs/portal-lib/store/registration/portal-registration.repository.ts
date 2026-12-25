import { Injectable } from '@nestjs/common';
import { Portal, Prisma } from 'generated/prisma';
import { PrismaService } from '@lib/core/prisma/prisma.service';

const REGISTERED_PORTAL_SELECT = {
    id: true,
    domain: true,
    clients: { select: { id: true, name: true } },
} as const satisfies Prisma.PortalSelect;

/** Портал из базы в объёме, нужном для проверки «такой уже есть». */
export type RegisteredPortal = Prisma.PortalGetPayload<{
    select: typeof REGISTERED_PORTAL_SELECT;
}>;

/** Поля нового портала; домен уже нормализован. */
export interface NewPortalRow {
    domain: string;
    clientId: bigint | null;
    number: number;
    key?: string;
    cRestClientId?: string;
    cRestClientSecret?: string;
    cRestWebHookUrl?: string;
}

/** Доступ к `portals` для регистрации портала. */
@Injectable()
export class PortalRegistrationRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Порталы, в чьём домене встречается искомый: старые записи могли
     * сохранить «https://…/» — точное сравнение делает сервис.
     */
    findDomainCandidates(domain: string): Promise<RegisteredPortal[]> {
        return this.prisma.portal.findMany({
            where: { domain: { contains: domain } },
            select: REGISTERED_PORTAL_SELECT,
            orderBy: { id: 'asc' },
        });
    }

    create(row: NewPortalRow): Promise<Portal> {
        return this.prisma.portal.create({
            data: {
                domain: row.domain,
                key: row.key,
                C_REST_CLIENT_ID: row.cRestClientId,
                C_REST_CLIENT_SECRET: row.cRestClientSecret,
                C_REST_WEB_HOOK_URL: row.cRestWebHookUrl,
                number: row.number,
                client_id: row.clientId,
            },
        });
    }
}
