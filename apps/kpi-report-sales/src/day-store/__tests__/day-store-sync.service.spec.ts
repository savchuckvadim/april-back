import { Logger } from '@nestjs/common';
import type {
    KpiDaySyncState,
    KpiDayWriteResult,
    KpiEventFactInput,
} from '@lib/kpi-day-store';
import { ListTotalOverLimitError } from '../../digest/lib/digest-page-loader';
import {
    DAY_STORE_LOCK_KIND,
    DAY_STORE_LOCK_WAIT,
} from '../constants/day-store.const';
import { DAY_STORE_SYNC_OUTCOME } from '../lib/day-store-sync.types';
import { DayStoreSyncService } from '../services/day-store-sync.service';
import type { DayStoreDayRead } from '../use-cases/day-store-day.reader';
import { dayStorePortalModel } from './day-store.fixture';

const mockRead = jest.fn<Promise<DayStoreDayRead>, [string]>();
jest.mock('../use-cases/day-store-day.reader', () => ({
    DayStoreDayReader: jest.fn().mockImplementation(() => ({
        read: mockRead,
    })),
}));

/** gsirk — Иркутск (UTC+8): 14.12.2026 12:00 местного. */
const DOMAIN = 'gsirk.bitrix24.ru';
const NOW = new Date('2026-12-14T04:00:00Z');
const MINUTE = 60 * 1000;

const fact = (elementId: number, eventDay: string): KpiEventFactInput => ({
    elementId,
    eventAt: `${eventDay} 10:00:00`,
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
});

const read = (facts: KpiEventFactInput[]): DayStoreDayRead => ({
    facts,
    total: facts.length,
    issues: { noType: 0, noAction: 0, noDate: 0, noId: 0 },
});

const state = (overrides: Partial<KpiDaySyncState>): KpiDaySyncState => ({
    day: '2026-12-14',
    source: 'events',
    status: 'ok',
    rowsCount: 3,
    syncedAt: null,
    attemptedAt: null,
    closedAt: null,
    error: null,
    checkResult: null,
    emptyReadMark: null,
    ...overrides,
});

const setup = (stored = 0) => {
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({
                PortalModel: dayStorePortalModel(),
                bitrix: { api: {} },
            }),
        ),
    };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
    const facts = {
        replaceDay: jest.fn(
            (
                _portal: bigint,
                day: string,
                rows: KpiEventFactInput[],
            ): Promise<KpiDayWriteResult> =>
                Promise.resolve({
                    inserted: rows.length,
                    updated: 0,
                    deleted: 0,
                    unchanged: 0,
                    duplicates: 0,
                    changedDays: [day],
                }),
        ),
        countDay: jest.fn(() => Promise.resolve(stored)),
    };
    const syncs = {
        findDay: jest.fn<Promise<KpiDaySyncState | null>, unknown[]>(() =>
            Promise.resolve(null),
        ),
        upsertDay: jest.fn(() => Promise.resolve()),
        setRowsCount: jest.fn(() => Promise.resolve()),
        setEmptyReadMark: jest.fn(() => Promise.resolve()),
    };
    const locks = {
        acquire: jest.fn(() => Promise.resolve({ key: 'k', token: 't' })),
        release: jest.fn(() => Promise.resolve()),
    };
    const service = new DayStoreSyncService(
        pbx as never,
        portals as never,
        facts as never,
        syncs as never,
        locks as never,
    );
    return { service, pbx, facts, syncs, locks };
};

const options = { pauseMs: 0, now: () => NOW };

describe('DayStoreSyncService', () => {
    beforeEach(() => mockRead.mockReset());

    it('прошлый день: читает, пишет по разнице, закрывает день старше вчерашнего; syncedAt — начало загрузки', async () => {
        const { service, facts, syncs, locks } = setup();
        mockRead.mockResolvedValue(read([fact(1, '2026-12-10')]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result).toEqual({
            day: '2026-12-10',
            outcome: DAY_STORE_SYNC_OUTCOME.ok,
            rows: 1,
        });
        // Джоба загрузки ждёт занятый замок до 5 минут.
        expect(locks.acquire).toHaveBeenCalledWith(
            DOMAIN,
            DAY_STORE_LOCK_KIND.dayLoad,
            DAY_STORE_LOCK_WAIT,
        );
        expect(facts.replaceDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            [fact(1, '2026-12-10')],
            NOW,
        );
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            {
                status: 'ok',
                rowsCount: 1,
                syncedAt: NOW,
                closedAt: NOW,
                error: null,
            },
        );
    });

    it('полная загрузка не двигает курсор дочитки и пересчитывает дни, откуда уехали строки', async () => {
        const { service, facts, syncs } = setup();
        facts.replaceDay.mockResolvedValueOnce({
            inserted: 0,
            updated: 1,
            deleted: 0,
            unchanged: 0,
            duplicates: 0,
            changedDays: ['2026-12-09', '2026-12-10'],
        });
        mockRead.mockResolvedValue(read([fact(1, '2026-12-10')]));
        await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(syncs.setRowsCount).toHaveBeenCalledTimes(1);
        expect(syncs.setRowsCount).toHaveBeenCalledWith(
            1n,
            '2026-12-09',
            'events',
            0,
        );
        const sources = syncs.upsertDay.mock.calls.map(
            call => (call as unknown[])[2],
        );
        expect(sources).not.toContain('topup');
    });

    it('день записан, а строка состояния упала — число строк дня и дней, откуда уехали строки, всё равно пересчитано', async () => {
        const { service, facts, syncs } = setup(4);
        facts.replaceDay.mockResolvedValueOnce({
            inserted: 1,
            updated: 0,
            deleted: 0,
            unchanged: 3,
            duplicates: 0,
            changedDays: ['2026-12-09', '2026-12-10'],
        });
        syncs.upsertDay
            .mockRejectedValueOnce(new Error('база недоступна'))
            .mockResolvedValue(undefined);
        mockRead.mockResolvedValue(read([fact(1, '2026-12-10')]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        const days = syncs.setRowsCount.mock.calls.map(
            call => (call as unknown[])[1],
        );
        expect(days).toEqual(['2026-12-10', '2026-12-09']);
    });

    it('вчерашний день по местному времени портала не закрывается', async () => {
        const { service, syncs } = setup();
        mockRead.mockResolvedValue(read([]));
        await service.syncDay(DOMAIN, '2026-12-13', options);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-13',
            'events',
            expect.objectContaining({ closedAt: null }),
        );
    });

    it('сегодня пробовали меньше 5 минут назад (даже с ошибкой) — не перечитывает', async () => {
        const { service, syncs, pbx } = setup();
        syncs.findDay.mockResolvedValue(
            state({
                status: 'error',
                syncedAt: new Date(NOW.getTime() - 2 * MINUTE),
            }),
        );
        const result = await service.syncDay(DOMAIN, '2026-12-14', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.throttled);
        expect(pbx.init).not.toHaveBeenCalled();
    });

    it('сегодня пробовали больше 5 минут назад — перечитывает', async () => {
        const { service, syncs } = setup();
        syncs.findDay.mockResolvedValue(
            state({ syncedAt: new Date(NOW.getTime() - 6 * MINUTE) }),
        );
        mockRead.mockResolvedValue(read([fact(1, '2026-12-14')]));
        const result = await service.syncDay(DOMAIN, '2026-12-14', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
    });

    it('замок занят дольше ожидания — locked с пояснением (сбой), чтения нет', async () => {
        const { service, locks } = setup();
        locks.acquire.mockResolvedValue(null as never);
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.locked);
        expect(result.message).toContain('занят');
        expect(mockRead).not.toHaveBeenCalled();
    });

    it('total больше предела — ошибка дня, ничего не записано, замок снят', async () => {
        const { service, facts, syncs, locks } = setup();
        mockRead.mockRejectedValue(
            new ListTotalOverLimitError(25_000, 20_000, 'день'),
        );
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(facts.replaceDay).not.toHaveBeenCalled();
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            expect.objectContaining({ status: 'error' }),
        );
        expect(locks.release).toHaveBeenCalled();
    });

    it('пустая выгрузка при лежащих строках — ошибка дня без удаления, отметка срабатывания в строку дня', async () => {
        const { service, facts, syncs } = setup(5);
        mockRead.mockResolvedValue(read([]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(result.message).toContain('подозрительно пустая');
        expect(facts.replaceDay).not.toHaveBeenCalled();
        expect(syncs.setEmptyReadMark).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            { stored: 5, read: 0, at: NOW.toISOString() },
        );
    });

    it('то же падение через 12 часов и позже после первой отметки — принимается, отметка снимается', async () => {
        const { service, facts, syncs } = setup(5);
        syncs.findDay.mockResolvedValue(
            state({
                day: '2026-12-10',
                status: 'error',
                emptyReadMark: {
                    stored: 5,
                    read: 0,
                    at: '2026-12-12T18:30:00.000Z',
                },
            }),
        );
        mockRead.mockResolvedValue(read([]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(facts.replaceDay).toHaveBeenCalled();
        expect(syncs.setEmptyReadMark).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            null,
        );
    });

    it('другое падение или раньше 12 часов после первой отметки — снова ошибка', async () => {
        const { service, facts, syncs } = setup(5);
        const markAt = (at: string, readCount: number) =>
            state({
                day: '2026-12-10',
                status: 'error',
                emptyReadMark: { stored: 5, read: readCount, at },
            });
        mockRead.mockResolvedValue(read([]));
        // 11 ч 59 мин после первой отметки.
        syncs.findDay.mockResolvedValueOnce(
            markAt('2026-12-13T16:01:00.000Z', 0),
        );
        expect(
            (await service.syncDay(DOMAIN, '2026-12-10', options)).outcome,
        ).toBe(DAY_STORE_SYNC_OUTCOME.error);
        // Другие числа.
        syncs.findDay.mockResolvedValueOnce(
            markAt('2026-12-12T18:30:00.000Z', 1),
        );
        expect(
            (await service.syncDay(DOMAIN, '2026-12-10', options)).outcome,
        ).toBe(DAY_STORE_SYNC_OUTCOME.error);
        expect(facts.replaceDay).not.toHaveBeenCalled();
    });

    it('ровно 12 часов после первой отметки — принимается', async () => {
        const { service, syncs } = setup(5);
        syncs.findDay.mockResolvedValue(
            state({
                day: '2026-12-10',
                status: 'error',
                emptyReadMark: {
                    stored: 5,
                    read: 0,
                    at: '2026-12-13T16:00:00.000Z',
                },
            }),
        );
        mockRead.mockResolvedValue(read([]));
        const result = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
    });

    it('повтор того же падения раньше 12 часов не отодвигает первую отметку', async () => {
        const { service, syncs } = setup(5);
        const first = { stored: 5, read: 0, at: '2026-12-14T01:00:00.000Z' };
        syncs.findDay.mockResolvedValue(
            state({ day: '2026-12-10', status: 'error', emptyReadMark: first }),
        );
        mockRead.mockResolvedValue(read([]));
        await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(syncs.setEmptyReadMark).toHaveBeenCalledWith(
            1n,
            '2026-12-10',
            'events',
            first,
        );
    });

    it('резкое падение (лежит 40, прочитано 3) — ошибка; с force — пишется', async () => {
        const { service, facts } = setup(40);
        mockRead.mockResolvedValue(
            read([
                fact(1, '2026-12-10'),
                fact(2, '2026-12-10'),
                fact(3, '2026-12-10'),
            ]),
        );
        const blocked = await service.syncDay(DOMAIN, '2026-12-10', options);
        expect(blocked.outcome).toBe(DAY_STORE_SYNC_OUTCOME.error);
        const forced = await service.syncDay(DOMAIN, '2026-12-10', {
            ...options,
            force: true,
        });
        expect(forced.outcome).toBe(DAY_STORE_SYNC_OUTCOME.ok);
        expect(facts.replaceDay).toHaveBeenCalledTimes(1);
    });

    it('история: закрытый загруженный день пропускается', async () => {
        const { service, syncs } = setup();
        syncs.findDay.mockResolvedValue(state({ closedAt: NOW }));
        const result = await service.syncDay(DOMAIN, '2026-12-01', {
            ...options,
            skipClosed: true,
        });
        expect(result).toEqual({
            day: '2026-12-01',
            outcome: DAY_STORE_SYNC_OUTCOME.skippedClosed,
            rows: 3,
        });
    });

    it('день позже сегодняшнего дня портала не читается', async () => {
        const { service } = setup();
        const result = await service.syncDay(DOMAIN, '2026-12-15', options);
        expect(result.outcome).toBe(DAY_STORE_SYNC_OUTCOME.future);
    });

    it('ошибка дня не останавливает остальные; Битрикс инициализируется один раз', async () => {
        const { service, pbx } = setup();
        mockRead
            .mockRejectedValueOnce(new Error('Битрикс недоступен'))
            .mockResolvedValueOnce(read([fact(2, '2026-12-11')]));
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(result => result.outcome)).toEqual([
            DAY_STORE_SYNC_OUTCOME.error,
            DAY_STORE_SYNC_OUTCOME.ok,
        ]);
        expect(results[0].message).toBe('Битрикс недоступен');
        expect(pbx.init).toHaveBeenCalledTimes(1);
    });

    it('лимит времени Битрикса — «повторить позже»: строка дня не трогается, остальные дни не читаются', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, syncs } = setup();
        mockRead.mockRejectedValueOnce(
            Object.assign(new Error('Request failed'), {
                response: {
                    status: 503,
                    data: { error: 'OPERATION_TIME_LIMIT' },
                },
            }),
        );
        const results = await service.syncDays(
            DOMAIN,
            ['2026-12-10', '2026-12-11'],
            options,
        );
        expect(results.map(item => item.outcome)).toEqual([
            'deferred',
            'deferred',
        ]);
        expect(syncs.upsertDay).not.toHaveBeenCalled();
        expect(mockRead).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });
});
