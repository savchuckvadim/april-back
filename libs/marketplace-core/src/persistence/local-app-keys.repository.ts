import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/core';
import { encrypt } from '@/shared/lib/utils/crypt.util';

/** Что видно о внесённых ключах — без секрета. */
export interface LocalAppKeysMeta {
    code: string;
    clientId: string;
    updatedAt: Date | null;
}

/** Когда последний раз обновляли токен портала и удалось ли. */
export interface LocalAppTokenState {
    at: Date | null;
    ok: boolean;
}

/** Последнее обновление токена портала (журнал bitrix_app_events). */
export interface LocalAppTokenEvent extends LocalAppTokenState {
    error: string | null;
}

/** Чьи события искать: по member_id или по домену. */
export interface LocalAppTokenIdentity {
    memberId: string | null;
    domain: string | null;
}

const TOKEN_REFRESH_EVENT = 'TOKEN_REFRESH';
const TOKEN_EVENT_ERROR = 'error';
const LOCAL_APP_SECRET_GROUP = 'local_app';

/**
 * Ключи локального приложения портала в bitrix_app_secrets
 * (`garant_local:<домен>`, `garant_local:mid:<member_id>`). Секрет —
 * шифрованно (тот же crypt.util, что у раздела админки «Ключи приложений»).
 */
@Injectable()
export class LocalAppKeysRepository {
    constructor(private readonly prisma: PrismaService) {}

    /**
     * Записать одну и ту же пару под все коды портала: и по домену, и по
     * member_id. Иначе старая строка по member_id (её ищут первой)
     * перекрыла бы новые ключи.
     */
    async saveKeys(
        codes: readonly string[],
        clientId: string,
        clientSecret: string,
    ): Promise<void> {
        const secret = encrypt(clientSecret);
        const now = new Date();
        await this.prisma.$transaction(async tx => {
            for (const code of codes) {
                const existing = await tx.bitrix_app_secrets.findFirst({
                    where: { code },
                    select: { id: true },
                });
                if (existing) {
                    await tx.bitrix_app_secrets.update({
                        where: { id: existing.id },
                        data: {
                            client_id: clientId,
                            client_secret: secret,
                            updated_at: now,
                        },
                    });
                } else {
                    await tx.bitrix_app_secrets.create({
                        data: {
                            code,
                            group: LOCAL_APP_SECRET_GROUP,
                            client_id: clientId,
                            client_secret: secret,
                            created_at: now,
                            updated_at: now,
                        },
                    });
                }
            }
        });
    }

    /** Первая найденная строка в порядке кодов (member_id, затем домен). */
    async findKeysMeta(
        codes: readonly string[],
    ): Promise<LocalAppKeysMeta | null> {
        const [meta] = await this.findKeysMetaMany([codes]);
        return meta;
    }

    /**
     * То же для многих порталов одним запросом: каждому списку кодов — его
     * строка (или null), в том же порядке.
     */
    async findKeysMetaMany(
        codeLists: readonly (readonly string[])[],
    ): Promise<(LocalAppKeysMeta | null)[]> {
        const wanted = [...new Set(codeLists.flat())];
        if (!wanted.length) return codeLists.map(() => null);
        const rows = await this.prisma.bitrix_app_secrets.findMany({
            where: { code: { in: wanted } },
            select: { code: true, client_id: true, updated_at: true },
        });
        const byCode = new Map<string, LocalAppKeysMeta>();
        for (const row of rows) {
            if (!row.client_id || byCode.has(row.code)) continue;
            byCode.set(row.code, {
                code: row.code,
                clientId: row.client_id,
                updatedAt: row.updated_at,
            });
        }
        return codeLists.map(codes => {
            const found = codes.find(code => byCode.has(code));
            return found ? (byCode.get(found) ?? null) : null;
        });
    }

    async lastTokenEvent(
        identity: LocalAppTokenIdentity,
    ): Promise<LocalAppTokenEvent | null> {
        const or = [
            identity.memberId ? { member_id: identity.memberId } : null,
            identity.domain ? { domain: identity.domain } : null,
        ].filter(
            (item): item is { member_id: string } | { domain: string } =>
                item !== null,
        );
        if (!or.length) return null;
        const row = await this.prisma.bitrix_app_events.findFirst({
            where: { event: TOKEN_REFRESH_EVENT, OR: or },
            orderBy: { created_at: 'desc' },
            select: { created_at: true, status: true, error_detail: true },
        });
        return row
            ? {
                  at: row.created_at,
                  ok: row.status !== TOKEN_EVENT_ERROR,
                  error: row.error_detail,
              }
            : null;
    }

    /**
     * Последнее обновление токена для многих порталов, в том же порядке.
     * Два запроса при любом числе порталов: время последнего события каждой
     * пары «member_id + домен», затем сами эти события.
     */
    async lastTokenEvents(
        identities: readonly LocalAppTokenIdentity[],
    ): Promise<(LocalAppTokenState | null)[]> {
        const memberIds = distinct(identities.map(item => item.memberId));
        const domains = distinct(identities.map(item => item.domain));
        if (!memberIds.length && !domains.length) {
            return identities.map(() => null);
        }
        const latest = await this.prisma.bitrix_app_events.groupBy({
            by: ['member_id', 'domain'],
            where: {
                event: TOKEN_REFRESH_EVENT,
                created_at: { not: null },
                OR: [
                    { member_id: { in: memberIds } },
                    { domain: { in: domains } },
                ],
            },
            _max: { created_at: true },
        });
        if (!latest.length) return identities.map(() => null);
        const rows = await this.prisma.bitrix_app_events.findMany({
            where: {
                event: TOKEN_REFRESH_EVENT,
                OR: latest.map(group => ({
                    member_id: group.member_id,
                    domain: group.domain,
                    created_at: group._max.created_at,
                })),
            },
            select: {
                member_id: true,
                domain: true,
                created_at: true,
                status: true,
            },
        });
        return identities.map(identity => lastEventOf(rows, identity));
    }
}

interface TokenEventRow {
    member_id: string | null;
    domain: string | null;
    created_at: Date | null;
    status: string;
}

/** Самое позднее событие портала — по member_id или по домену. */
function lastEventOf(
    rows: readonly TokenEventRow[],
    identity: LocalAppTokenIdentity,
): LocalAppTokenState | null {
    let last: TokenEventRow | null = null;
    for (const row of rows) {
        const own =
            sameText(row.member_id, identity.memberId) ||
            sameText(row.domain, identity.domain);
        if (own && timeOf(row) > (last ? timeOf(last) : -1)) last = row;
    }
    return last
        ? { at: last.created_at, ok: last.status !== TOKEN_EVENT_ERROR }
        : null;
}

const timeOf = (row: TokenEventRow): number => row.created_at?.getTime() ?? 0;

/** Сравнение без регистра — как сравнивает строки сама база. */
const sameText = (left: string | null, right: string | null): boolean =>
    Boolean(left && right && left.toLowerCase() === right.toLowerCase());

const distinct = (values: readonly (string | null)[]): string[] => [
    ...new Set(values.filter((value): value is string => Boolean(value))),
];
