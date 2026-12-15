import { BadRequestException, NotFoundException } from '@nestjs/common';
import { JobNames, QueueNames } from '@lib/queue';
import { KPI_DAY_STORE_JOB_OPTIONS } from '../constants/kpi-day-store-jobs.const';
import { KpiDayStoreJobsService } from '../services/kpi-day-store-jobs.service';
import { KpiDayStoreStatusService } from '../services/kpi-day-store-status.service';
import type { KpiDaySyncState } from '../types/kpi-day-sync.type';

const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T21:00:00Z');

describe('KpiDayStoreJobsService', () => {
    const setup = (busy: unknown[] = [], markerFree = true) => {
        const queue = { getJobs: jest.fn(() => Promise.resolve(busy)) };
        const dispatcher = {
            dispatch: jest.fn(() => Promise.resolve({})),
            getQueue: jest.fn(() => queue),
        };
        const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
        const client = {
            set: jest.fn(() => Promise.resolve(markerFree ? 'OK' : null)),
        };
        const redis = { getClient: () => client };
        return {
            service: new KpiDayStoreJobsService(
                dispatcher as never,
                portals as never,
                redis as never,
            ),
            dispatcher,
            portals,
            queue,
            client,
        };
    };
    const input = (from: string, to: string, force?: boolean) => ({
        domain: DOMAIN,
        from,
        to,
        ...(force === undefined ? {} : { force }),
    });

    it('история: в очереди самый свежий месяц, остальные — цепочкой от свежего к старому', async () => {
        const { service, dispatcher } = setup();
        const result = await service.backfill(
            input('2026-10-15', '2026-12-14'),
            NOW,
        );
        const stamp = String(NOW.getTime());
        const jobId = `kpi-day-store:backfill:${DOMAIN}:2026-12-01:2026-12-14:${stamp}`;
        expect(result).toEqual(
            expect.objectContaining({
                status: 'queued',
                jobId,
                months: [
                    { from: '2026-12-01', to: '2026-12-14' },
                    { from: '2026-11-01', to: '2026-11-30' },
                    { from: '2026-10-15', to: '2026-10-31' },
                ],
            }),
        );
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            {
                kind: 'range',
                domain: DOMAIN,
                from: '2026-12-01',
                to: '2026-12-14',
                reason: 'backfill',
                stamp,
                chain: [
                    { from: '2026-11-01', to: '2026-11-30' },
                    { from: '2026-10-15', to: '2026-10-31' },
                ],
            },
            jobId,
            KPI_DAY_STORE_JOB_OPTIONS,
        );
    });

    it('перечитка с force передаёт флаг в джобу', async () => {
        const { service, dispatcher } = setup();
        await service.resync(input('2026-12-10', '2026-12-14', true), NOW);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            expect.objectContaining({ reason: 'resync', force: true }),
            expect.stringContaining('kpi-day-store:resync:'),
            KPI_DAY_STORE_JOB_OPTIONS,
        );
    });

    it('у портала уже идёт загрузка — новая не ставится, ответ «уже идёт»', async () => {
        const { service, dispatcher } = setup([
            { data: { kind: 'check', domain: DOMAIN } },
            { data: { kind: 'range', domain: 'other.bitrix24.ru' } },
            { data: { kind: 'range', domain: DOMAIN } },
        ]);
        const result = await service.backfill(
            input('2026-12-01', '2026-12-14'),
            NOW,
        );
        expect(result).toEqual(
            expect.objectContaining({
                status: 'already-running',
                jobId: null,
                months: [],
            }),
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('маркер постановки на портал уже стоит (второй клик) — новая не ставится', async () => {
        const { service, dispatcher, client } = setup([], false);
        const result = await service.backfill(
            input('2026-12-01', '2026-12-14'),
            NOW,
        );
        expect(result.status).toBe('already-running');
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(client.set).toHaveBeenCalledWith(
            `kpi-day-store:enqueue-marker:${DOMAIN}`,
            '1',
            'EX',
            60,
            'NX',
        );
    });

    it('чужие джобы и сверки «уже идёт» не считаются', async () => {
        const { service, dispatcher } = setup([
            { data: { kind: 'check', domain: DOMAIN } },
            { data: { kind: 'range', domain: 'other.bitrix24.ru' } },
            null,
        ]);
        const result = await service.resync(
            input('2026-12-01', '2026-12-14'),
            NOW,
        );
        expect(result.status).toBe('queued');
        expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it('сначала портал (404), потом период; неверный период — 400, джоб нет', async () => {
        const { service, dispatcher, portals } = setup();
        portals.requirePortalId.mockRejectedValueOnce(
            new NotFoundException('Портал не найден'),
        );
        await expect(
            service.backfill(input('2026-12-14', '2026-12-01'), NOW),
        ).rejects.toBeInstanceOf(NotFoundException);
        await expect(
            service.backfill(input('2026-12-14', '2026-12-01'), NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
            service.backfill(input('2024-01-01', '2026-12-01'), NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });
});

describe('KpiDayStoreStatusService', () => {
    const state = (
        day: string,
        overrides: Partial<KpiDaySyncState> = {},
    ): KpiDaySyncState => ({
        day,
        source: 'events',
        status: 'ok',
        rowsCount: 100,
        syncedAt: new Date('2026-12-15T02:30:00Z'),
        attemptedAt: new Date('2026-12-15T02:30:00Z'),
        closedAt: null,
        error: null,
        checkResult: null,
        emptyReadMark: null,
        ...overrides,
    });

    it('каждый день диапазона: загруженные, с ошибкой, не загружавшиеся; сводка', async () => {
        const portals = { requirePortalId: jest.fn(() => Promise.resolve(1n)) };
        const syncs = {
            listRange: jest.fn(
                (_portal: bigint, _from: string, _to: string, source: string) =>
                    Promise.resolve(
                        source === 'calls'
                            ? [
                                  state('2026-12-02', {
                                      source: 'calls',
                                      rowsCount: 240,
                                  }),
                              ]
                            : [
                                  state('2026-12-01', {
                                      closedAt: new Date(
                                          '2026-12-03T02:30:00Z',
                                      ),
                                  }),
                                  state('2026-12-02', {
                                      status: 'error',
                                      rowsCount: 0,
                                      error: 'обрыв',
                                  }),
                              ],
                    ),
            ),
        };
        const service = new KpiDayStoreStatusService(
            portals as never,
            syncs as never,
        );
        const result = await service.status(DOMAIN, '2026-12-01', '2026-12-03');
        expect(result.summary).toEqual({
            ok: 1,
            error: 1,
            missing: 1,
            closed: 1,
            rows: 100,
        });
        expect(
            result.days.map(day => [day.day, day.status, day.closed]),
        ).toEqual([
            ['2026-12-01', 'ok', true],
            ['2026-12-02', 'error', false],
            ['2026-12-03', 'missing', false],
        ]);
        expect(result.days[0].closedAt).toBe('2026-12-03T02:30:00.000Z');
        expect(result.days[1].error).toBe('обрыв');
        // Телефония — рядом: свои дни и сводка (строк — звонков).
        expect(result.calls.summary).toEqual({
            ok: 1,
            error: 0,
            missing: 2,
            closed: 0,
            rows: 240,
        });
        expect(result.calls.days.map(day => day.status)).toEqual([
            'missing',
            'ok',
            'missing',
        ]);
    });

    it('слишком длинный период — 400 до чтения базы', async () => {
        const portals = { requirePortalId: jest.fn() };
        const service = new KpiDayStoreStatusService(
            portals as never,
            { listRange: jest.fn() } as never,
        );
        await expect(
            service.status(DOMAIN, '2024-01-01', '2026-12-01'),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(portals.requirePortalId).not.toHaveBeenCalled();
    });
});
