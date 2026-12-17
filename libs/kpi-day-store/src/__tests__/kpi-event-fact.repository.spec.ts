import type { Prisma } from 'generated/prisma';
import { KpiEventFactRepository } from '../repositories/kpi-event-fact.repository';
import type { KpiEventFactInput } from '../types/kpi-event-fact.type';

type Row = Prisma.KpiEventFactCreateManyInput;

interface Where {
    portalId?: bigint;
    eventDay?: Date;
    elementId?: { in: bigint[] };
    OR?: Where[];
}

const matches = (row: Row, where: Where): boolean =>
    (where.portalId === undefined || row.portalId === where.portalId) &&
    (where.eventDay === undefined ||
        (row.eventDay as Date).getTime() === where.eventDay.getTime()) &&
    (where.elementId === undefined ||
        where.elementId.in.includes(row.elementId as bigint)) &&
    (where.OR === undefined || where.OR.some(part => matches(row, part)));

/** Таблица kpi_event_facts в памяти + счётчик записей в базу. */
class FakeEventFacts {
    rows: Row[] = [];
    writes = { inserted: 0, updated: 0, deleted: 0, selects: 0 };

    findMany({ where }: { where: Where }): Promise<Row[]> {
        this.writes.selects += 1;
        return Promise.resolve(this.rows.filter(row => matches(row, where)));
    }

    deleteMany({ where }: { where: Where }): Promise<{ count: number }> {
        const before = this.rows.length;
        this.rows = this.rows.filter(row => !matches(row, where));
        this.writes.deleted += before - this.rows.length;
        return Promise.resolve({ count: before - this.rows.length });
    }

    createMany({ data }: { data: Row[] }): Promise<{ count: number }> {
        for (const row of data) {
            const busy = this.rows.some(
                existing =>
                    existing.portalId === row.portalId &&
                    existing.elementId === row.elementId,
            );
            if (busy) throw new Error('Unique constraint (portal, element)');
            this.rows.push(row);
        }
        this.writes.inserted += data.length;
        return Promise.resolve({ count: data.length });
    }

    update(args: {
        where: { portalId_elementId: { portalId: bigint; elementId: bigint } };
        data: Partial<Row>;
    }): Promise<Row> {
        const key = args.where.portalId_elementId;
        const index = this.rows.findIndex(
            row =>
                row.portalId === key.portalId &&
                row.elementId === key.elementId,
        );
        if (index < 0) throw new Error('Record to update not found');
        this.rows[index] = { ...this.rows[index], ...args.data };
        this.writes.updated += 1;
        return Promise.resolve(this.rows[index]);
    }

    resetCounters(): void {
        this.writes = { inserted: 0, updated: 0, deleted: 0, selects: 0 };
    }
}

const setup = () => {
    const kpiEventFact = new FakeEventFacts();
    const prisma = {
        kpiEventFact,
        $transaction: <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
            fn({ kpiEventFact }),
    };
    return {
        repository: new KpiEventFactRepository(prisma as never),
        table: kpiEventFact,
    };
};

const fact = (
    elementId: number,
    eventDay: string,
    overrides: Partial<KpiEventFactInput> = {},
): KpiEventFactInput => ({
    elementId,
    eventAt: `${eventDay} 10:15:00`,
    eventDay,
    eventHour: 10,
    planAt: null,
    planDay: null,
    responsibleId: 7,
    eventType: 'call',
    eventAction: 'done',
    workStatus: null,
    resultStatus: null,
    noresultReason: null,
    failReason: null,
    clientType: null,
    tags: [],
    companyId: null,
    dealId: null,
    leadId: null,
    contactId: null,
    ...overrides,
});

/** Содержимое таблицы: портал, элемент, день — для сравнения. */
const content = (rows: Row[]): string[] =>
    rows
        .map(
            row =>
                `${String(row.portalId)}:${String(row.elementId)}:` +
                `${(row.eventDay as Date).toISOString().slice(0, 10)}`,
        )
        .sort();

const DAY = '2026-12-14';
const FIRST_SYNC = new Date('2026-12-14T05:00:00Z');
const SECOND_SYNC = new Date('2026-12-14T05:10:00Z');

describe('KpiEventFactRepository.replaceDay (запись по разнице)', () => {
    it('первая запись: uuid, местное время без сдвига пояса', async () => {
        const { repository, table } = setup();
        const result = await repository.replaceDay(
            1n,
            DAY,
            [
                fact(10, DAY, {
                    planAt: '2026-12-16 09:00:00',
                    planDay: '2026-12-16',
                    tags: ['law_forum'],
                }),
            ],
            FIRST_SYNC,
        );
        expect(result).toEqual({
            inserted: 1,
            updated: 0,
            deleted: 0,
            unchanged: 0,
            duplicates: 0,
            changedDays: [DAY],
        });
        const [row] = table.rows;
        expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(row.elementId).toBe(10n);
        expect((row.eventAt as Date).toISOString()).toBe(
            '2026-12-14T10:15:00.000Z',
        );
        expect((row.planDay as Date).toISOString()).toBe(
            '2026-12-16T00:00:00.000Z',
        );
        expect(row.tags).toEqual(['law_forum']);
        expect(row.syncedAt).toBe(FIRST_SYNC);
    });

    it('повтор того же дня — ни одной записи в базу, syncedAt не меняется', async () => {
        const { repository, table } = setup();
        const facts = [fact(1, DAY), fact(2, DAY, { tags: ['a', 'b'] })];
        await repository.replaceDay(1n, DAY, facts, FIRST_SYNC);
        table.resetCounters();
        const result = await repository.replaceDay(1n, DAY, facts, SECOND_SYNC);
        expect(result).toEqual({
            inserted: 0,
            updated: 0,
            deleted: 0,
            unchanged: 2,
            duplicates: 0,
            changedDays: [],
        });
        expect(table.writes).toEqual({
            inserted: 0,
            updated: 0,
            deleted: 0,
            selects: 1,
        });
        expect(table.rows.every(row => row.syncedAt === FIRST_SYNC)).toBe(true);
    });

    it('новая запись — одна вставка', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(1n, DAY, [fact(1, DAY)], FIRST_SYNC);
        table.resetCounters();
        const result = await repository.replaceDay(
            1n,
            DAY,
            [fact(1, DAY), fact(2, DAY)],
            SECOND_SYNC,
        );
        expect(result).toEqual(
            expect.objectContaining({ inserted: 1, unchanged: 1 }),
        );
        expect(table.writes).toEqual(
            expect.objectContaining({ inserted: 1, updated: 0, deleted: 0 }),
        );
    });

    it('правка поля — одно обновление, только у изменившейся строки', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(
            1n,
            DAY,
            [fact(1, DAY), fact(2, DAY)],
            FIRST_SYNC,
        );
        table.resetCounters();
        const result = await repository.replaceDay(
            1n,
            DAY,
            [
                fact(1, DAY),
                fact(2, DAY, { resultStatus: 'op_call_result_yes' }),
            ],
            SECOND_SYNC,
        );
        expect(result).toEqual(
            expect.objectContaining({ updated: 1, unchanged: 1 }),
        );
        expect(table.writes).toEqual(
            expect.objectContaining({ inserted: 0, updated: 1, deleted: 0 }),
        );
        const changed = table.rows.find(row => row.elementId === 2n);
        const same = table.rows.find(row => row.elementId === 1n);
        expect(changed?.resultStatus).toBe('op_call_result_yes');
        expect(changed?.syncedAt).toBe(SECOND_SYNC);
        expect(same?.syncedAt).toBe(FIRST_SYNC);
    });

    it('запись пропала в Битриксе — одно удаление', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(
            1n,
            DAY,
            [fact(1, DAY), fact(2, DAY)],
            FIRST_SYNC,
        );
        table.resetCounters();
        const result = await repository.replaceDay(1n, DAY, [fact(1, DAY)]);
        expect(result).toEqual(
            expect.objectContaining({
                deleted: 1,
                unchanged: 1,
                changedDays: [DAY],
            }),
        );
        expect(table.writes).toEqual(
            expect.objectContaining({ inserted: 0, updated: 0, deleted: 1 }),
        );
        expect(content(table.rows)).toEqual(['1:1:2026-12-14']);
    });

    it('запись переехала с другого дня — обновление, а не дубль; соседи дня не тронуты', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(1n, '2026-12-13', [
            fact(5, '2026-12-13'),
            fact(6, '2026-12-13'),
        ]);
        await repository.replaceDay(1n, DAY, [fact(1, DAY)]);
        table.resetCounters();
        // Финал 5 переписан в Битриксе с датой 14-го.
        const result = await repository.replaceDay(1n, DAY, [
            fact(1, DAY),
            fact(5, DAY),
        ]);
        // У дня, откуда запись уехала, тоже пересчитывается число строк.
        expect(result).toEqual({
            inserted: 0,
            updated: 1,
            deleted: 0,
            unchanged: 1,
            duplicates: 0,
            changedDays: ['2026-12-13', DAY],
        });
        expect(content(table.rows)).toEqual([
            '1:1:2026-12-14',
            '1:5:2026-12-14',
            '1:6:2026-12-13',
        ]);
    });

    it('чужой портал не трогается; повтор элемента в выгрузке — последний', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(2n, DAY, [fact(1, DAY)]);
        const result = await repository.replaceDay(1n, DAY, [
            fact(1, DAY, { eventAction: 'plan' }),
            fact(1, DAY, { eventAction: 'done' }),
        ]);
        expect(result).toEqual(
            expect.objectContaining({ inserted: 1, duplicates: 1 }),
        );
        expect(content(table.rows)).toEqual([
            '1:1:2026-12-14',
            '2:1:2026-12-14',
        ]);
        expect(table.rows.find(row => row.portalId === 1n)?.eventAction).toBe(
            'done',
        );
    });

    it('большой день читается и пишется кусками', async () => {
        const { repository, table } = setup();
        const facts = Array.from({ length: 2_500 }, (_, index) =>
            fact(index + 1, DAY),
        );
        const result = await repository.replaceDay(1n, DAY, facts);
        expect(result.inserted).toBe(2_500);
        expect(table.writes.selects).toBe(3);
        expect(table.rows).toHaveLength(2_500);
    });
});

describe('KpiEventFactRepository.upsertFacts (дочитка)', () => {
    it('запись задним числом ложится в свой день; строки дня не удаляются', async () => {
        const { repository, table } = setup();
        await repository.replaceDay(1n, DAY, [fact(1, DAY), fact(2, DAY)]);
        table.resetCounters();
        // Дочитка: новая запись 14-го и «досланная» запись за 10-е.
        const result = await repository.upsertFacts(
            1n,
            [fact(3, DAY), fact(4, '2026-12-10')],
            SECOND_SYNC,
        );
        expect(result).toEqual({
            inserted: 2,
            updated: 0,
            deleted: 0,
            unchanged: 0,
            duplicates: 0,
            changedDays: ['2026-12-10', DAY],
        });
        expect(content(table.rows)).toEqual([
            '1:1:2026-12-14',
            '1:2:2026-12-14',
            '1:3:2026-12-14',
            '1:4:2026-12-10',
        ]);
    });

    it('повтор дочитки — ни одной записи в базу', async () => {
        const { repository, table } = setup();
        const facts = [fact(3, DAY), fact(4, '2026-12-10')];
        await repository.upsertFacts(1n, facts, FIRST_SYNC);
        table.resetCounters();
        const result = await repository.upsertFacts(1n, facts, SECOND_SYNC);
        expect(result).toEqual(
            expect.objectContaining({ unchanged: 2, changedDays: [] }),
        );
        expect(table.writes).toEqual({
            inserted: 0,
            updated: 0,
            deleted: 0,
            selects: 1,
        });
    });

    it('правка записи из дочитки — обновление на месте', async () => {
        const { repository, table } = setup();
        await repository.upsertFacts(1n, [fact(3, DAY)], FIRST_SYNC);
        const result = await repository.upsertFacts(
            1n,
            [fact(3, DAY, { tags: ['law_forum'] })],
            SECOND_SYNC,
        );
        expect(result).toEqual(expect.objectContaining({ updated: 1 }));
        expect(table.rows).toHaveLength(1);
        expect(table.rows[0].tags).toEqual(['law_forum']);
    });

    it('пустая дочитка — в базу не ходит', async () => {
        const { repository, table } = setup();
        const result = await repository.upsertFacts(1n, []);
        expect(result.inserted + result.updated).toBe(0);
        expect(table.writes.selects).toBe(0);
    });

    it('последний elementId портала и число строк дня', async () => {
        const aggregate = jest.fn(() =>
            Promise.resolve({ _max: { elementId: 99n } }),
        );
        const count = jest.fn(() => Promise.resolve(12));
        const repository = new KpiEventFactRepository({
            kpiEventFact: { aggregate, count },
        } as never);
        expect(await repository.maxElementId(1n)).toBe(99);
        expect(await repository.countDay(1n, DAY)).toBe(12);
        aggregate.mockResolvedValue({ _max: { elementId: null } } as never);
        expect(await repository.maxElementId(1n)).toBeNull();
    });
});

describe('KpiEventFactRepository: чтение для счёта', () => {
    it('строки периода → записи для счёта; без сотрудников — запроса нет', async () => {
        const findMany = jest.fn(() =>
            Promise.resolve([
                {
                    elementId: 10n,
                    eventAt: new Date('2026-12-14T10:30:00Z'),
                    eventDay: new Date('2026-12-14T00:00:00Z'),
                    planDay: null,
                    responsibleId: 7,
                    eventType: 'call',
                    eventAction: 'done',
                    clientType: 'state',
                    tags: ['law_forum', 3],
                    companyId: 700,
                    leadId: null,
                    dealId: 50,
                },
            ]),
        );
        const repository = new KpiEventFactRepository({
            kpiEventFact: { findMany },
        } as never);
        const query = {
            portalId: 1n,
            from: '2026-12-01',
            to: DAY,
            responsibleIds: [7],
        };
        expect(await repository.findByEventDays(query)).toEqual([
            {
                elementId: 10,
                eventAt: '2026-12-14 10:30:00',
                eventDay: DAY,
                planDay: null,
                responsibleId: 7,
                eventType: 'call',
                eventAction: 'done',
                clientType: 'state',
                tags: ['law_forum'],
                companyId: 700,
                leadId: null,
                dealId: 50,
            },
        ]);
        expect(
            await repository.findByPlanDays({ ...query, responsibleIds: [] }, [
                'plan',
            ]),
        ).toEqual([]);
        expect(findMany).toHaveBeenCalledTimes(1);
    });
});
