import { JobNames, QueueNames } from '@/modules/queue';
import { KPI_DAY_STORE_CHECK_JOB_OPTIONS } from '@lib/kpi-day-store';
import type { ReportGetFiltersDto } from '../../report/dto/kpi-report-request.dto';
import { resolveReportViewOptions } from '../../report/lib/report-view-options';
import type { ReportData } from '../../shared/dto/kpi.dto';
import { usersKeyOf } from '../lib/day-store-report-counts.util';
import { DayStoreCheckDispatcher } from '../services/day-store-check-dispatcher.service';
import { DAY_STORE_DEPARTAMENT } from './day-store.fixture';

const DOMAIN = 'april-garant.bitrix24.ru';
/** 20.12.2026 12:00 по Москве. */
const NOW = new Date('2026-12-20T09:00:00Z');

const REPORT = [
    {
        id: 7,
        userName: 'Анна Тестов',
        user: {},
        kpi: [{ id: 'call_done', action: {}, count: 3 }],
    },
] as unknown as ReportData[];

const filters = (dateFrom: string, dateTo: string): ReportGetFiltersDto =>
    ({
        dateFrom,
        dateTo,
        departament: DAY_STORE_DEPARTAMENT,
    }) as ReportGetFiltersDto;

const setup = (mode = 'shadow') => {
    const modes = { mode: jest.fn(() => Promise.resolve(mode)) };
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve({})) };
    return {
        service: new DayStoreCheckDispatcher(
            modes as never,
            dispatcher as never,
        ),
        dispatcher,
    };
};

const input = (from: string, to: string) => ({
    domain: DOMAIN,
    filters: filters(from, to),
    report: REPORT,
    view: resolveReportViewOptions({}),
    truncated: ['7:call_due'],
});

describe('DayStoreCheckDispatcher', () => {
    it('период из закрытых дней — джоба сверки в очередь хранилища со счётчиками отчёта', async () => {
        const { service, dispatcher } = setup();
        const jobId = await service.enqueueFromReport(
            input('2026-12-01', '2026-12-19'),
            NOW,
        );
        const expectedId = `kpi-day-store:check:${DOMAIN}:2026-12-01:2026-12-19:${usersKeyOf(['7', '8'])}`;
        expect(jobId).toBe(expectedId);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            QueueNames.KPI_DAY_STORE,
            JobNames.KPI_DAY_STORE_TASK,
            expect.objectContaining({
                kind: 'check',
                domain: DOMAIN,
                from: '2026-12-01',
                to: '2026-12-19',
                userIds: ['7', '8'],
                baseline: {
                    users: { '7': { call_done: 3 } },
                },
                truncated: ['7:call_due'],
            }) as Record<string, unknown>,
            expectedId,
            KPI_DAY_STORE_CHECK_JOB_OPTIONS,
        );
    });

    it('в данных джобы (Redis) нет имён сотрудников — только id', async () => {
        const { service, dispatcher } = setup();
        await service.enqueueFromReport(input('2026-12-01', '2026-12-19'), NOW);
        const calls = dispatcher.dispatch.mock.calls as unknown[][];
        const data = JSON.stringify(calls[0][2]);
        expect(data).not.toContain('Анна');
        expect(data).not.toContain('Тестов');
        expect(data).not.toContain('NAME');
    });

    it('упавшая джоба сверки удаляется сразу — повтор по тому же jobId не блокируется', () => {
        expect(KPI_DAY_STORE_CHECK_JOB_OPTIONS).toEqual(
            expect.objectContaining({
                removeOnComplete: true,
                removeOnFail: true,
            }),
        );
    });

    it('период задевает сегодня — не ставится', async () => {
        const { service, dispatcher } = setup();
        expect(
            await service.enqueueFromReport(
                input('2026-12-01', '2026-12-20'),
                NOW,
            ),
        ).toBeNull();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('режим off — не ставится', async () => {
        const { service, dispatcher } = setup('off');
        expect(
            await service.enqueueFromReport(
                input('2026-12-01', '2026-12-10'),
                NOW,
            ),
        ).toBeNull();
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });

    it('отпечаток состава не зависит от порядка и повторов', () => {
        expect(usersKeyOf(['8', '7', '7'])).toBe(usersKeyOf([7, 8]));
        expect(usersKeyOf(['7'])).not.toBe(usersKeyOf(['8']));
    });
});
