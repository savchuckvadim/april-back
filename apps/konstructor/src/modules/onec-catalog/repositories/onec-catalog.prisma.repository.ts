import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@lib/core';
import {
    bigintConvertToNumber,
    convertToBigint,
    PageSlice,
    PageWindow,
} from '@lib/shared';
import {
    OnecCatalogItem as OnecCatalogItemRow,
    Prisma,
} from 'generated/prisma';
import {
    OnecCatalogItem,
    OnecMapping,
    OnecMappingEntity,
    ParsedCatalogItem,
} from '../type/onec-catalog.type';
import { CatalogImportPlan } from '../lib/plan-catalog-import';
import {
    OnecCatalogItemFilter,
    OnecCatalogItemPatch,
    OnecCatalogRepository,
    OnecCatalogSummary,
    OnecMappableEntity,
    OnecMappingWrite,
} from './onec-catalog.repository';

const toItem = (row: OnecCatalogItemRow): OnecCatalogItem => ({
    id: row.id,
    portalId: bigintConvertToNumber(row.portalId),
    catalog: row.catalog,
    itemKey: row.itemKey,
    guid: row.guid,
    code: row.code,
    name: row.name,
    synonym: row.synonym,
    isFolder: row.isFolder,
    inn: row.inn,
    kpp: row.kpp,
    position: row.position,
    data:
        row.data && typeof row.data === 'object' && !Array.isArray(row.data)
            ? (row.data as Record<string, unknown>)
            : {},
    removedAt: row.removedAt,
});

const itemFields = (item: ParsedCatalogItem) => ({
    guid: item.guid,
    code: item.code,
    name: item.name.slice(0, 500),
    synonym: item.synonym,
    isFolder: item.isFolder,
    inn: item.inn,
    kpp: item.kpp,
    position: item.position,
    data: item.data as Prisma.InputJsonValue,
});

const toMapping = (row: {
    entityType: string;
    entityCode: string;
    catalog: string;
    itemKey: string;
    source: string;
}): OnecMapping => ({
    entityType: row.entityType as OnecMappingEntity,
    entityCode: row.entityCode,
    catalog: row.catalog,
    itemKey: row.itemKey,
    source: row.source === 'auto' ? 'auto' : 'manual',
});

/** Имя менеджера из снимка счёта: снимок пишем сами, читаем осторожно. */
const managerNameOf = (snapshot: unknown): string | null => {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const manager = (snapshot as { manager?: unknown }).manager;
    if (!manager || typeof manager !== 'object') return null;
    const name = (manager as { name?: unknown }).name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
};

@Injectable()
export class OnecCatalogPrismaRepository implements OnecCatalogRepository {
    constructor(private readonly prisma: PrismaService) {}

    async findPortalDomain(portalId: number): Promise<string | null> {
        const portal = await this.prisma.portal.findUnique({
            where: { id: convertToBigint(portalId) },
            select: { domain: true },
        });
        return portal?.domain ?? null;
    }

    async summary(portalId: number): Promise<OnecCatalogSummary[]> {
        const rows = await this.prisma.onecCatalogItem.findMany({
            where: { portalId: convertToBigint(portalId) },
            select: { catalog: true, removedAt: true, isFolder: true },
        });
        const byCatalog = new Map<string, OnecCatalogSummary>();
        for (const row of rows) {
            const current = byCatalog.get(row.catalog) ?? {
                catalog: row.catalog,
                total: 0,
                removed: 0,
                folders: 0,
            };
            byCatalog.set(row.catalog, {
                catalog: row.catalog,
                total: current.total + 1,
                removed: current.removed + (row.removedAt ? 1 : 0),
                folders: current.folders + (row.isFolder ? 1 : 0),
            });
        }
        return [...byCatalog.values()];
    }

    async listItems(
        portalId: number,
        filter: OnecCatalogItemFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecCatalogItem>> {
        const search = filter.search?.trim();
        const where: Prisma.OnecCatalogItemWhereInput = {
            portalId: convertToBigint(portalId),
            ...(filter.catalog ? { catalog: filter.catalog } : {}),
            ...(filter.includeRemoved ? {} : { removedAt: null }),
            ...(search
                ? {
                      OR: [
                          { name: { contains: search } },
                          { code: { contains: search } },
                          { guid: { contains: search } },
                      ],
                  }
                : {}),
        };
        const [rows, total] = await Promise.all([
            this.prisma.onecCatalogItem.findMany({
                where,
                orderBy: [{ catalog: 'asc' }, { position: 'asc' }],
                skip: window.skip,
                take: window.take,
            }),
            this.prisma.onecCatalogItem.count({ where }),
        ]);
        return { items: rows.map(toItem), total };
    }

    async itemsOf(
        portalId: number,
        catalogs: readonly string[],
    ): Promise<OnecCatalogItem[]> {
        if (!catalogs.length) return [];
        const rows = await this.prisma.onecCatalogItem.findMany({
            where: {
                portalId: convertToBigint(portalId),
                catalog: { in: [...catalogs] },
            },
            orderBy: [{ catalog: 'asc' }, { position: 'asc' }],
        });
        return rows.map(toItem);
    }

    async applyImport(
        portalId: number,
        plan: CatalogImportPlan,
    ): Promise<void> {
        const portal = convertToBigint(portalId);
        const catalog = plan.section.catalog;
        await this.prisma.$transaction(async tx => {
            const now = new Date();
            if (plan.create.length) {
                await tx.onecCatalogItem.createMany({
                    data: plan.create.map(item => ({
                        id: randomUUID(),
                        createdAt: now,
                        updatedAt: now,
                        portalId: portal,
                        catalog,
                        itemKey: item.itemKey,
                        ...itemFields(item),
                    })),
                });
            }
            for (const { id, item } of [...plan.update, ...plan.restore]) {
                await tx.onecCatalogItem.update({
                    where: { id },
                    data: {
                        ...itemFields(item),
                        removedAt: null,
                        updatedAt: now,
                    },
                });
            }
            if (plan.remove.length) {
                await tx.onecCatalogItem.updateMany({
                    where: {
                        id: { in: plan.remove.map(item => item.id) },
                    },
                    data: { removedAt: now, updatedAt: now },
                });
            }
            for (const move of plan.moved) {
                await tx.onecMapping.updateMany({
                    where: { portalId: portal, catalog, itemKey: move.fromKey },
                    data: { itemKey: move.toKey, updatedAt: now },
                });
            }
        });
    }

    async updateItem(
        portalId: number,
        id: string,
        patch: OnecCatalogItemPatch,
    ): Promise<OnecCatalogItem | null> {
        const updated = await this.prisma.onecCatalogItem.updateMany({
            where: { id, portalId: convertToBigint(portalId) },
            data: {
                ...(patch.name !== undefined
                    ? { name: patch.name.slice(0, 500) }
                    : {}),
                ...(patch.code !== undefined ? { code: patch.code } : {}),
                ...(patch.restore ? { removedAt: null } : {}),
                updatedAt: new Date(),
            },
        });
        if (!updated.count) return null;
        const row = await this.prisma.onecCatalogItem.findUnique({
            where: { id },
        });
        return row ? toItem(row) : null;
    }

    async mappings(
        portalId: number,
        entityType?: OnecMappingEntity | null,
    ): Promise<OnecMapping[]> {
        const rows = await this.prisma.onecMapping.findMany({
            where: {
                portalId: convertToBigint(portalId),
                ...(entityType ? { entityType } : {}),
            },
        });
        return rows.map(toMapping);
    }

    async mappingsByItems(
        portalId: number,
        catalog: string,
        itemKeys: readonly string[],
    ): Promise<OnecMapping[]> {
        if (!itemKeys.length) return [];
        const rows = await this.prisma.onecMapping.findMany({
            where: {
                portalId: convertToBigint(portalId),
                catalog,
                itemKey: { in: [...itemKeys] },
            },
        });
        return rows.map(toMapping);
    }

    async writeMappings(
        portalId: number,
        entityType: OnecMappingEntity,
        entries: readonly OnecMappingWrite[],
        singleTarget: boolean,
    ): Promise<number> {
        const portal = convertToBigint(portalId);
        return this.prisma.$transaction(async tx => {
            const now = new Date();
            let written = 0;
            for (const entry of entries) {
                if (singleTarget || !entry.itemKey) {
                    await tx.onecMapping.deleteMany({
                        where: {
                            portalId: portal,
                            entityType,
                            entityCode: entry.entityCode,
                            ...(singleTarget ? {} : { catalog: entry.catalog }),
                        },
                    });
                }
                if (!entry.itemKey) {
                    written += 1;
                    continue;
                }
                await tx.onecMapping.upsert({
                    where: {
                        portalId_entityType_entityCode_catalog: {
                            portalId: portal,
                            entityType,
                            entityCode: entry.entityCode,
                            catalog: entry.catalog,
                        },
                    },
                    create: {
                        id: randomUUID(),
                        createdAt: now,
                        updatedAt: now,
                        portalId: portal,
                        entityType,
                        entityCode: entry.entityCode,
                        catalog: entry.catalog,
                        itemKey: entry.itemKey,
                        source: entry.source,
                    },
                    update: {
                        itemKey: entry.itemKey,
                        source: entry.source,
                        updatedAt: now,
                    },
                });
                written += 1;
            }
            return written;
        });
    }

    async complects(): Promise<OnecMappableEntity[]> {
        const rows = await this.prisma.complects.findMany({
            select: {
                code: true,
                name: true,
                fullName: true,
                shortName: true,
                number: true,
            },
            orderBy: { number: 'asc' },
        });
        return rows.map(row => ({
            code: row.code,
            name: row.fullName || row.name,
            names: [row.fullName, row.name, row.shortName],
            hint: `№ ${row.number}`,
        }));
    }

    async supplies(): Promise<OnecMappableEntity[]> {
        const rows = await this.prisma.supplies.findMany({
            select: {
                code: true,
                name: true,
                fullName: true,
                shortName: true,
                type: true,
            },
            orderBy: { name: 'asc' },
        });
        return rows.map(row => ({
            code: row.code,
            name: row.fullName || row.name,
            names: [row.fullName, row.name, row.shortName],
            hint: row.type,
        }));
    }

    async infoblocks(): Promise<OnecMappableEntity[]> {
        const rows = await this.prisma.infoblock.findMany({
            select: { code: true, name: true, title: true, number: true },
            orderBy: { number: 'asc' },
        });
        return rows.map(row => ({
            code: row.code,
            name: row.title || row.name,
            names: [row.title, row.name],
            hint: `№ ${row.number}`,
        }));
    }

    async supplyTypes(): Promise<string[]> {
        const rows = await this.prisma.supplies.findMany({
            select: { type: true },
            distinct: ['type'],
        });
        return rows
            .map(row => row.type)
            .filter(Boolean)
            .sort();
    }

    async managers(portalId: number): Promise<OnecMappableEntity[]> {
        const rows = await this.prisma.konstructorInvoice.findMany({
            where: {
                portalId: convertToBigint(portalId),
                userId: { not: null },
            },
            distinct: ['userId'],
            select: { userId: true, snapshot: true },
            orderBy: { createdAt: 'desc' },
        });
        return rows.flatMap(row => {
            if (!row.userId) return [];
            const name = managerNameOf(row.snapshot);
            return [
                {
                    code: String(row.userId),
                    name: name ?? `Сотрудник ${row.userId}`,
                    // в 1С менеджеры записаны по имени: подсказка по первому слову
                    names: name ? [name, name.split(/\s+/)[0]] : [],
                    hint: `id ${row.userId}`,
                },
            ];
        });
    }

    async complectCodeByNumber(number: number): Promise<string | null> {
        const row = await this.prisma.complects.findFirst({
            where: { number },
            select: { code: true },
        });
        return row?.code ?? null;
    }
}
