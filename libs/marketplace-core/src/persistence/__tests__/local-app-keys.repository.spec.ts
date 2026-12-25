import { PrismaService } from '@/core';
import { LocalAppKeysRepository } from '../local-app-keys.repository';

const at = (time: string) => new Date(`2026-12-15T${time}Z`);

interface TokenRow {
    member_id: string | null;
    domain: string | null;
    created_at: Date;
    status: string;
}

interface SecretRow {
    code: string;
    client_id: string;
    updated_at: Date | null;
}

function setup(rows: { secrets?: SecretRow[]; events?: TokenRow[] } = {}) {
    const events = rows.events ?? [];
    const findSecrets = jest.fn((args: { where: { code: { in: string[] } } }) =>
        Promise.resolve(
            (rows.secrets ?? []).filter(row =>
                args.where.code.in.includes(row.code),
            ),
        ),
    );
    /** Группировка «member_id + домен» с последним временем, как в базе. */
    const groupEvents = jest.fn(() => {
        const latest = new Map<string, TokenRow>();
        for (const row of events) {
            const key = `${row.member_id}|${row.domain}`;
            const known = latest.get(key);
            if (!known || known.created_at < row.created_at) {
                latest.set(key, row);
            }
        }
        return Promise.resolve(
            [...latest.values()].map(row => ({
                member_id: row.member_id,
                domain: row.domain,
                _max: { created_at: row.created_at },
            })),
        );
    });
    const findEvents = jest.fn(
        (args: {
            where: { OR: Omit<TokenRow, 'status'>[] };
        }): Promise<TokenRow[]> =>
            Promise.resolve(
                events.filter(row =>
                    args.where.OR.some(
                        item =>
                            item.member_id === row.member_id &&
                            item.domain === row.domain &&
                            item.created_at === row.created_at,
                    ),
                ),
            ),
    );
    const prisma = {
        bitrix_app_secrets: { findMany: findSecrets },
        bitrix_app_events: { groupBy: groupEvents, findMany: findEvents },
    };
    const repository = new LocalAppKeysRepository(
        prisma as unknown as PrismaService,
    );
    return { repository, findSecrets, groupEvents, findEvents };
}

describe('LocalAppKeysRepository: много порталов сразу', () => {
    it('ключи: каждому портала — первая найденная строка в порядке его кодов, одним запросом', async () => {
        const { repository, findSecrets } = setup({
            secrets: [
                {
                    code: 'garant_local:a.ru',
                    client_id: 'local.a',
                    updated_at: null,
                },
                {
                    code: 'garant_local:mid:a',
                    client_id: 'local.mid.a',
                    updated_at: at('10:00:00'),
                },
                {
                    code: 'garant_local:b.ru',
                    client_id: '',
                    updated_at: null,
                },
            ],
        });

        const found = await repository.findKeysMetaMany([
            ['garant_local:mid:a', 'garant_local:a.ru'],
            ['garant_local:b.ru'],
            [],
            ['garant_local:a.ru'],
        ]);

        expect(found.map(item => item?.clientId ?? null)).toEqual([
            'local.mid.a',
            null,
            null,
            'local.a',
        ]);
        expect(findSecrets).toHaveBeenCalledTimes(1);
    });

    it('кодов нет ни у кого — база не читается', async () => {
        const { repository, findSecrets } = setup();
        expect(await repository.findKeysMetaMany([[], []])).toEqual([
            null,
            null,
        ]);
        expect(findSecrets).not.toHaveBeenCalled();
    });

    it('одиночный поиск идёт тем же путём', async () => {
        const { repository } = setup({
            secrets: [
                {
                    code: 'garant_local:a.ru',
                    client_id: 'local.a',
                    updated_at: null,
                },
            ],
        });
        expect(
            await repository.findKeysMeta([
                'garant_local:mid:a',
                'garant_local:a.ru',
            ]),
        ).toEqual({
            code: 'garant_local:a.ru',
            clientId: 'local.a',
            updatedAt: null,
        });
        expect(await repository.findKeysMeta(['garant_local:c.ru'])).toBeNull();
    });

    it('токены: последнее событие портала по member_id или домену, два запроса на всех', async () => {
        const { repository, groupEvents, findEvents } = setup({
            events: [
                {
                    member_id: 'mid-a',
                    domain: 'a.ru',
                    created_at: at('09:00:00'),
                    status: 'processed',
                },
                {
                    member_id: 'mid-a',
                    domain: 'a.ru',
                    created_at: at('10:00:00'),
                    status: 'error',
                },
                {
                    member_id: null,
                    domain: 'B.ru',
                    created_at: at('08:00:00'),
                    status: 'processed',
                },
            ],
        });

        const events = await repository.lastTokenEvents([
            { memberId: 'mid-a', domain: null },
            { memberId: null, domain: 'b.ru' },
            { memberId: 'mid-c', domain: 'c.ru' },
            { memberId: null, domain: null },
        ]);

        expect(events).toEqual([
            { at: at('10:00:00'), ok: false },
            { at: at('08:00:00'), ok: true },
            null,
            null,
        ]);
        expect(groupEvents).toHaveBeenCalledTimes(1);
        expect(findEvents).toHaveBeenCalledTimes(1);
    });

    it('у порталов нет ни member_id, ни домена — журнал не читается', async () => {
        const { repository, groupEvents } = setup();
        expect(
            await repository.lastTokenEvents([
                { memberId: null, domain: null },
            ]),
        ).toEqual([null]);
        expect(groupEvents).not.toHaveBeenCalled();
    });

    it('событий ещё не было — второй запрос не нужен', async () => {
        const { repository, findEvents } = setup();
        expect(
            await repository.lastTokenEvents([
                { memberId: 'mid-a', domain: 'a.ru' },
            ]),
        ).toEqual([null]);
        expect(findEvents).not.toHaveBeenCalled();
    });
});
