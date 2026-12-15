import type { Job } from 'bull';
import type { ReportKpiJob } from '../dto/report-kpi.job.dto';
import { ReportRecountGuard } from '../queue/report-recount.guard';

const AT = {
    app: 'kpi-report',
    domain: 'example.bitrix24.ru',
    resultKey: 'v3:result:k:ds',
};
const STARTED_AT = 1_765_800_000_000;

const jobOf = (data: Partial<ReportKpiJob>, id = 'job-1'): Job<ReportKpiJob> =>
    ({
        id,
        processedOn: STARTED_AT,
        data: { domain: AT.domain, resultKey: AT.resultKey, ...data },
    }) as unknown as Job<ReportKpiJob>;

const setup = (supersedes = false) => {
    const recounts = {
        renew: jest.fn(() => Promise.resolve()),
        release: jest.fn(() => Promise.resolve()),
        supersedes: jest.fn(() => Promise.resolve(supersedes)),
    };
    const guarded = { guarded: true };
    const cache = {
        guarded: jest.fn<typeof guarded, [() => Promise<boolean>]>(
            () => guarded,
        ),
    };
    const logger = { log: jest.fn() };
    const guardOf = (job: Job<ReportKpiJob>) =>
        new ReportRecountGuard(recounts as never, logger, job, AT.app);
    return { recounts, cache, guarded, guardOf };
};

describe('ReportRecountGuard', () => {
    it('режим не on — всё как раньше: кэш без защиты, отметок и Redis нет', async () => {
        const { recounts, cache, guardOf } = setup(true);
        for (const forceRefresh of [true, false]) {
            const guard = guardOf(jobOf({ dayStore: false, forceRefresh }));
            await guard.start();
            expect(guard.cache(cache as never)).toBe(cache);
            await expect(guard.superseded()).resolves.toBe(false);
            await guard.finish();
        }
        expect(recounts.renew).not.toHaveBeenCalled();
        expect(recounts.release).not.toHaveBeenCalled();
        expect(recounts.supersedes).not.toHaveBeenCalled();
    });

    it('пересчёт: взялся в работу — продлевает свою отметку, закончил — снимает свою (токен — id задачи)', async () => {
        const { recounts, cache, guardOf } = setup();
        const guard = guardOf(
            jobOf({ dayStore: true, forceRefresh: true }, 'k:force'),
        );
        await guard.start();
        expect(guard.cache(cache as never)).toBe(cache);
        await guard.finish();
        expect(recounts.renew).toHaveBeenCalledWith(AT, 'k:force');
        expect(recounts.release).toHaveBeenCalledWith(AT, 'k:force');
    });

    it('обычная задача: кэш под защитой, «не итоговый» — по отметке и поколению от её начала', async () => {
        const { recounts, cache, guarded, guardOf } = setup(true);
        const guard = guardOf(jobOf({ dayStore: true }));
        expect(guard.cache(cache as never)).toBe(guarded);
        await expect(cache.guarded.mock.calls[0][0]()).resolves.toBe(true);
        await expect(guard.superseded()).resolves.toBe(true);
        expect(recounts.supersedes).toHaveBeenCalledWith(AT, STARTED_AT);
        await guard.finish();
        expect(recounts.release).not.toHaveBeenCalled();
    });
});
