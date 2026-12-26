import { Injectable } from '@nestjs/common';
import { Client, Portal } from 'generated/prisma';
import { PrismaService } from '@/core/prisma';

/** Портал перед удалением: чей и какие старые ключи в строке. */
export type PortalToDelete = Pick<
    Portal,
    | 'id'
    | 'domain'
    | 'member_id'
    | 'C_REST_CLIENT_ID'
    | 'C_REST_CLIENT_SECRET'
    | 'C_REST_WEB_HOOK_URL'
>;

export type ClientToDelete = Pick<Client, 'id' | 'name'>;

/** Удаляемые записи: прочитать и удалить. Проверки — в сервисах. */
@Injectable()
export class DeletionTargetRepository {
    constructor(private readonly prisma: PrismaService) {}

    findPortal(id: number): Promise<PortalToDelete | null> {
        return this.prisma.portal.findUnique({
            where: { id: BigInt(id) },
            select: {
                id: true,
                domain: true,
                member_id: true,
                C_REST_CLIENT_ID: true,
                C_REST_CLIENT_SECRET: true,
                C_REST_WEB_HOOK_URL: true,
            },
        });
    }

    findClient(id: number): Promise<ClientToDelete | null> {
        return this.prisma.client.findUnique({
            where: { id: BigInt(id) },
            select: { id: true, name: true },
        });
    }

    async deletePortal(id: bigint): Promise<void> {
        await this.prisma.portal.delete({ where: { id } });
    }

    async deleteClient(id: bigint): Promise<void> {
        await this.prisma.client.delete({ where: { id } });
    }
}
