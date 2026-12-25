import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/prisma';
import { PortalRepository } from './portal.repository';
import { PortalEntity } from './portal.entity';
import {
    createPortalEntityFromPrisma,
    PortalWithRelations,
} from './lib/portal-entity.util';
import { Prisma } from 'generated/prisma';
import { convertToBigint } from '@lib/shared';
import { PortalKeyName, PortalKeysRecord } from './keys/portal-key.const';

@Injectable()
export class PortalPrismaRepository implements PortalRepository {
    constructor(private readonly prisma: PrismaService) {}

    async create(portal: Partial<PortalEntity>): Promise<PortalEntity | null> {
        const allPortalsCount: number = await this.prisma.portal.count();
        const result = await this.prisma.portal.create({
            data: {
                created_at: new Date(),
                updated_at: new Date(),
                number: allPortalsCount + 1,
                C_REST_CLIENT_ID: portal.cRestClientId!,
                C_REST_CLIENT_SECRET: portal.cRestClientSecret!,
                C_REST_WEB_HOOK_URL: portal.cRestWebHookUrl!,
                domain: portal.domain!,
                key: portal.key!,
                client_id: convertToBigint(portal.clientId!),
            },
        });
        return createPortalEntityFromPrisma(result);
    }
    async update(portal: Partial<PortalEntity>): Promise<PortalEntity | null> {
        const data: Prisma.PortalUpdateInput = {
            updated_at: new Date(),
        };

        if (portal.domain !== undefined) {
            data.domain = portal.domain;
        }

        if (portal.key !== undefined) {
            data.key = portal.key;
        }

        if (portal.cRestClientId !== undefined) {
            data.C_REST_CLIENT_ID = portal.cRestClientId;
        }

        if (portal.cRestClientSecret !== undefined) {
            data.C_REST_CLIENT_SECRET = portal.cRestClientSecret;
        }

        if (portal.cRestWebHookUrl !== undefined) {
            data.C_REST_WEB_HOOK_URL = portal.cRestWebHookUrl;
        }

        // 🔥 ВОТ ГЛАВНОЕ убрать на продакшен client будет пущиться только в create
        if (portal.clientId) {
            data.clients = {
                connect: {
                    id: BigInt(portal.clientId),
                },
            };
        }

        const result = await this.prisma.portal.update({
            where: { id: BigInt(portal.id!) },
            data,
        });

        return createPortalEntityFromPrisma(result);
    }
    async delete(id: number): Promise<void> {
        await this.prisma.portal.delete({
            where: { id: BigInt(id) },
        });
    }
    async deleteByClientId(clientId: number): Promise<void> {
        await this.prisma.portal.deleteMany({
            where: { client_id: BigInt(clientId) },
        });
    }
    async findById(id: number): Promise<PortalEntity | null> {
        const result = await this.prisma.portal.findUnique({
            where: { id: BigInt(id) },
            include: {
                agents: true,
                templates: true,
                clients: true,
            },
        });

        if (!result) return null;

        return createPortalEntityFromPrisma(result as PortalWithRelations);
    }
    async findByDomain(domain: string): Promise<PortalEntity | null> {
        const result = await this.prisma.portal.findFirst({
            where: { domain },
            include: {
                agents: true,
                templates: true,
                clients: true,
            },
        });
        if (!result) return null;
        return createPortalEntityFromPrisma(result as PortalWithRelations);
    }
    async findByClientId(clientId: number): Promise<PortalEntity[] | null> {
        const result = await this.prisma.portal.findMany({
            where: { client_id: BigInt(clientId.toString()) },
        });
        if (!result) return null;
        return result.map(portal => createPortalEntityFromPrisma(portal));
    }
    async findMany(): Promise<PortalEntity[] | null> {
        const result = await this.prisma.portal.findMany();
        if (!result) return null;

        return result.map(portal => createPortalEntityFromPrisma(portal));
    }

    async findManyWithRelations(): Promise<PortalEntity[] | null> {
        const result = (await this.prisma.portal.findMany({
            include: {
                agents: true,
                templates: true,
                clients: true,
            },
        })) as PortalWithRelations[] | null;

        if (!result) return null;

        return result.map(portal => createPortalEntityFromPrisma(portal));
    }

    async updateWebhook(
        domain: string,
        webhook: string,
    ): Promise<PortalEntity | null> {
        const result = await this.prisma.portal.findFirst({
            where: { domain },
        });
        if (!result) return null;
        const updated = await this.prisma.portal.update({
            where: { id: result.id },
            data: {
                C_REST_WEB_HOOK_URL: webhook,
                C_REST_CLIENT_ID: webhook,
                C_REST_CLIENT_SECRET: webhook,
            },
        });
        return createPortalEntityFromPrisma(updated);
    }

    async findKeysById(id: number): Promise<PortalKeysRecord | null> {
        const result = await this.prisma.portal.findUnique({
            where: { id: BigInt(id) },
            select: {
                nestKey: true,
                nestKonstructorKey: true,
                nestReportKey: true,
                nestEventsKey: true,
                nestServiceKey: true,
                nestWebhooksKey: true,
                nestScheduleKey: true,
                vibeKey: true,
                llmKey: true,
                llmBaseUrl: true,
                llmModelName: true,
                onecKey: true,
            },
        });
        return result;
    }

    async findNestKeysByIds(
        ids: readonly number[],
    ): Promise<Map<number, string | null>> {
        if (!ids.length) return new Map();
        const rows = await this.prisma.portal.findMany({
            where: { id: { in: ids.map(id => BigInt(id)) } },
            select: { id: true, nestKey: true },
        });
        return new Map(rows.map(row => [Number(row.id), row.nestKey]));
    }

    async updateKey(
        id: number,
        key: PortalKeyName,
        value: string | null,
    ): Promise<void> {
        const data: Prisma.PortalUpdateInput = { updated_at: new Date() };
        data[key] = value;
        await this.prisma.portal.update({
            where: { id: BigInt(id) },
            data,
        });
    }
}
