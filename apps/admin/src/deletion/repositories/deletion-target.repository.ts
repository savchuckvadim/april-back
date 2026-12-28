import { Injectable } from '@nestjs/common';
import { Client, Portal } from 'generated/prisma';
import { PrismaService } from '@/core/prisma';
import { CABINET_TOKENABLE_TYPE } from '@lib/cabinet/domain/cabinet.constants';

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

    /**
     * Заготовка вместе с поставщиками: внешнего ключа на портал у них нет,
     * сами они остались бы в базе ничьими.
     */
    async deletePlaceholderPortal(id: bigint): Promise<void> {
        await this.prisma.$transaction(async tx => {
            const providers = await tx.agents.findMany({
                where: { portalId: id },
                select: { id: true },
            });
            const agentIds = providers.map(provider => provider.id);
            await tx.rqs.deleteMany({ where: { agentId: { in: agentIds } } });
            await tx.agents.deleteMany({ where: { id: { in: agentIds } } });
            await tx.portal.delete({ where: { id } });
        });
    }

    /** Учётки организации база удаляет сама, их ссылки и входы — нет. */
    async deleteClient(id: bigint): Promise<void> {
        await this.prisma.$transaction(async tx => {
            const users = await tx.user.findMany({
                where: { client_id: id },
                select: { id: true },
            });
            await tx.personal_access_tokens.deleteMany({
                where: {
                    tokenable_type: CABINET_TOKENABLE_TYPE,
                    tokenable_id: { in: users.map(user => user.id) },
                },
            });
            await tx.client.delete({ where: { id } });
        });
    }
}
