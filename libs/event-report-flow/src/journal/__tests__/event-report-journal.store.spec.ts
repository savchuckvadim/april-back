import { Logger } from '@nestjs/common';
import { EnumEventFlowStatus } from '../../status/event-flow-operation.dto';
import { EventReportJournalStore } from '../event-report-journal.store';
import {
    EVENT_REPORT_JOURNAL_MAX_RETRIES,
    EVENT_REPORT_JOURNAL_TTL_MS,
    EVENT_REPORT_JOURNAL_TTL_SECONDS,
    JOURNAL_FAILED_DOMAINS_KEY,
    journalEntryKey,
    journalFailedKey,
} from '../event-report-journal.const';
import {
    EVENT_REPORT_FAILURE_STAGE,
    EVENT_REPORT_RETRY_SOURCE,
    EventReportJournalFailure,
} from '../event-report-journal.types';
import { FakeRedis } from '../../__tests__/fake-redis.fixture';
import {
    JOURNAL_DOMAIN as DOMAIN,
    JOURNAL_OPERATION_ID as OP,
    makeJournalDraft,
} from '../../__tests__/journal-draft.fixture';

/**
 * Журнал отчётов «Звонков» на 3 дня (решение владельца 04.12.2026):
 * garantservisvoronezh, задача 828507 — отчёт пропал, данных для ручного
 * восстановления не было.
 */
const make = () => {
    const redis = new FakeRedis();
    const store = new EventReportJournalStore(redis.asService());
    return { redis, store };
};

const failure = (
    at: string,
    over: Partial<EventReportJournalFailure> = {},
): EventReportJournalFailure => ({
    at,
    stage: EVENT_REPORT_FAILURE_STAGE.write,
    screen: 'Битрикс не подтвердил запись отчёта — часть могла сохраниться.',
    journal: 'Request failed with status code 500',
    ...over,
});

describe('EventReportJournalStore — запись при приёме и итог', () => {
    it('выдержка — ровно 3 дня', () => {
        expect(EVENT_REPORT_JOURNAL_TTL_SECONDS).toBe(3 * 24 * 60 * 60);
    });

    it('приём: тело отчёта, кто, по кому, «в очереди», без повторов — на 3 дня', async () => {
        const { redis, store } = make();
        const draft = makeJournalDraft();

        await store.recordQueued(draft, '2026-12-04T08:09:44.500Z', null);

        const entry = await store.read(DOMAIN, OP);
        expect(entry).toMatchObject({
            ...draft,
            outcome: {
                status: EnumEventFlowStatus.QUEUED,
                at: '2026-12-04T08:09:44.500Z',
                startedAt: null,
            },
            lastFailure: null,
            retries: [],
        });
        expect(redis.ttl.get(journalEntryKey(DOMAIN, OP))).toBe(
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
        );
    });

    it('итог: «выполняется» с моментом начала, затем «выполнен» — каждый раз ещё на 3 дня', async () => {
        const { redis, store } = make();
        await store.recordQueued(
            makeJournalDraft(),
            '2026-12-04T08:09:44Z',
            null,
        );
        redis.ttl.delete(journalEntryKey(DOMAIN, OP));

        await store.markRunning(DOMAIN, OP, '2026-12-04T08:09:45.000Z');
        await store.markDone(DOMAIN, OP, '2026-12-04T08:09:50.000Z');

        expect((await store.read(DOMAIN, OP))?.outcome).toEqual({
            status: EnumEventFlowStatus.DONE,
            at: '2026-12-04T08:09:50.000Z',
            startedAt: '2026-12-04T08:09:45.000Z',
        });
        expect(redis.ttl.get(journalEntryKey(DOMAIN, OP))).toBe(
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
        );
        // Выполненный отчёт в индекс упавших не попадает.
        expect(await store.listFailed()).toEqual([]);
    });

    it('сбой: «упал», этап, оба текста — и строка в индексе упавших портала', async () => {
        const { store } = make();
        await store.recordQueued(
            makeJournalDraft(),
            '2026-12-04T08:09:44Z',
            null,
        );
        await store.markRunning(DOMAIN, OP, '2026-12-04T08:09:45.000Z');

        await store.markFailed(DOMAIN, OP, failure('2026-12-04T08:09:47.000Z'));

        const entry = await store.read(DOMAIN, OP);
        expect(entry?.outcome).toEqual({
            status: EnumEventFlowStatus.FAILED,
            at: '2026-12-04T08:09:47.000Z',
            startedAt: '2026-12-04T08:09:45.000Z',
        });
        expect(entry?.lastFailure).toEqual(failure('2026-12-04T08:09:47.000Z'));
        const listed = await store.listFailed(
            undefined,
            new Date('2026-12-04T09:00:00.000Z'),
        );
        expect(listed.map(e => e.operationId)).toEqual([OP]);
    });

    it('повтор: «в очереди», строка повтора (кто, когда), прошлый сбой остаётся', async () => {
        const { store } = make();
        await store.recordQueued(
            makeJournalDraft(),
            '2026-12-04T08:09:44Z',
            null,
        );
        await store.markFailed(DOMAIN, OP, failure('2026-12-04T08:09:47.000Z'));
        const retry = {
            at: '2026-12-04T09:00:00.000Z',
            source: EVENT_REPORT_RETRY_SOURCE.admin,
            by: 'vadim',
        };

        // Вторая запись приходит с ДРУГИМ черновиком — запись не перетирается.
        await store.recordQueued(
            makeJournalDraft({ receivedAt: '2026-12-04T09:00:00.000Z' }),
            '2026-12-04T09:00:00.000Z',
            retry,
        );

        const entry = await store.read(DOMAIN, OP);
        expect(entry?.receivedAt).toBe('2026-12-04T08:09:44.000Z');
        expect(entry?.outcome.status).toBe(EnumEventFlowStatus.QUEUED);
        expect(entry?.retries).toEqual([retry]);
        expect(entry?.lastFailure?.at).toBe('2026-12-04T08:09:47.000Z');
        // Повторённый остаётся в «Отчётах с ошибкой» — с итогом повтора.
        await store.markDone(DOMAIN, OP, '2026-12-04T09:00:05.000Z');
        const [listed] = await store.listFailed(
            DOMAIN,
            new Date('2026-12-04T09:01:00.000Z'),
        );
        expect(listed.outcome.status).toBe(EnumEventFlowStatus.DONE);
    });

    it('повторов в записи не больше потолка — журнал не растёт от нажатий', async () => {
        const { store } = make();
        await store.recordQueued(
            makeJournalDraft(),
            '2026-12-04T08:00:00Z',
            null,
        );
        for (let i = 0; i < EVENT_REPORT_JOURNAL_MAX_RETRIES + 5; i++) {
            await store.recordQueued(
                makeJournalDraft(),
                `2026-12-04T09:00:${i}Z`,
                {
                    at: `n${i}`,
                    source: EVENT_REPORT_RETRY_SOURCE.front,
                    by: null,
                },
            );
        }
        const retries = (await store.read(DOMAIN, OP))?.retries ?? [];
        expect(retries).toHaveLength(EVENT_REPORT_JOURNAL_MAX_RETRIES);
        expect(retries[retries.length - 1].at).toBe(
            `n${EVENT_REPORT_JOURNAL_MAX_RETRIES + 4}`,
        );
    });
});

describe('EventReportJournalStore — индекс упавших не растёт вечно', () => {
    it('падения старше 3 дней срезаются при каждой записи, ключи индекса живут 3 дня', async () => {
        const { redis, store } = make();
        const old = new Date('2026-12-01T08:00:00.000Z');
        const fresh = new Date(old.getTime() + EVENT_REPORT_JOURNAL_TTL_MS + 1);
        await store.recordQueued(makeJournalDraft(), old.toISOString(), null);
        await store.markFailed(DOMAIN, OP, failure(old.toISOString()));
        const second = makeJournalDraft({ operationId: 'op-fresh' });
        await store.recordQueued(second, fresh.toISOString(), null);

        await store.markFailed(
            DOMAIN,
            'op-fresh',
            failure(fresh.toISOString()),
        );

        expect([
            ...(redis.sets.get(journalFailedKey(DOMAIN))?.keys() ?? []),
        ]).toEqual(['op-fresh']);
        expect(redis.ttl.get(journalFailedKey(DOMAIN))).toBe(
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
        );
        expect(redis.ttl.get(JOURNAL_FAILED_DOMAINS_KEY)).toBe(
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
        );
    });

    it('список — только за 3 дня, все порталы, новые сверху; фильтр по домену', async () => {
        const { store } = make();
        const other = 'gsirk.bitrix24.ru';
        await store.recordQueued(
            makeJournalDraft(),
            '2026-12-04T08:00:00Z',
            null,
        );
        await store.markFailed(DOMAIN, OP, failure('2026-12-04T08:00:05.000Z'));
        const draft = makeJournalDraft({ domain: other, operationId: 'op-2' });
        await store.recordQueued(draft, '2026-12-04T10:00:00Z', null);
        await store.markFailed(
            other,
            'op-2',
            failure('2026-12-04T10:00:05.000Z'),
        );
        const now = new Date('2026-12-05T00:00:00.000Z');

        const all = await store.listFailed(undefined, now);
        expect(all.map(e => e.operationId)).toEqual(['op-2', OP]);
        const onlyOne = await store.listFailed(DOMAIN, now);
        expect(onlyOne.map(e => e.operationId)).toEqual([OP]);
        const later = new Date('2026-12-07T09:00:00.000Z');
        expect(
            (await store.listFailed(undefined, later)).map(e => e.operationId),
        ).toEqual(['op-2']);
    });
});

describe('EventReportJournalStore — сбой Redis не роняет отчёт', () => {
    it('приём, итог и сбой при упавшем Redis не бросают — только предупреждение', async () => {
        const { redis, store } = make();
        redis.failing = true;
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);

        await expect(
            store.recordQueued(
                makeJournalDraft(),
                '2026-12-04T08:00:00Z',
                null,
            ),
        ).resolves.toBeUndefined();
        await expect(
            store.markRunning(DOMAIN, OP, '2026-12-04T08:00:01Z'),
        ).resolves.toBeUndefined();
        await expect(
            store.markFailed(DOMAIN, OP, failure('2026-12-04T08:00:02Z')),
        ).resolves.toBeUndefined();

        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('отчёт идёт дальше'),
        );
        warn.mockRestore();
    });

    it('записи нет (приём не записался) — итог не создаёт пустую запись', async () => {
        const { redis, store } = make();
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);

        await store.markFailed(DOMAIN, OP, failure('2026-12-04T08:00:02Z'));

        expect(redis.values.size).toBe(0);
        expect(redis.sets.size).toBe(0);
        warn.mockRestore();
    });

    it('чтение для админки ошибку Redis не прячет', async () => {
        const { redis, store } = make();
        redis.failing = true;

        await expect(store.read(DOMAIN, OP)).rejects.toThrow('redis down');
        await expect(store.listFailed()).rejects.toThrow('redis down');
    });
});
