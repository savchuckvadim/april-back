import { OwnerReportSourceService } from '../owner-report-source.service';
import { buildOwnerReportKey } from '../owner-report.cache-key.util';
import {
    DOMAIN,
    NOW,
    closedData,
    makeJob,
    preliminaryData,
    prepareJobSpec,
} from './owner-report-preliminary.job.fixture';

/**
 * Предварительный отчёт и хранилище снапшотов: финальный снапшот месяца не
 * затирается, а список периодов, сборка квартала и выпуск по расписанию
 * предварительного отчёта не видят.
 */

describe('предварительный отчёт и хранилище снапшотов', () => {
    prepareJobSpec();

    it('финальный снапшот месяца не затирается и не меняется ни на байт', async () => {
        const { job, store, reader } = makeJob();
        await job.execute(
            closedData('2026-11', '2026-11-01', '2026-11-30'),
            NOW,
        );
        const before = JSON.stringify(store.records);
        expect(store.upsert).toHaveBeenCalledTimes(1);

        await job.execute(preliminaryData(), NOW);

        expect(store.upsert).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(store.records)).toBe(before);
        const final = await reader.payload(DOMAIN, 'month', '2026-11');
        expect(final?.to).toBe('2026-11-30');
        expect(final && 'preliminary' in final).toBe(false);
    });

    it('в списке периодов (availablePeriods) предварительного нет, снапшота месяца нет', async () => {
        const { job, reader } = makeJob();
        await job.execute(
            closedData('2026-10', '2026-10-01', '2026-10-31'),
            NOW,
        );
        await job.execute(preliminaryData(), NOW);
        expect(await reader.availablePeriods(DOMAIN, 'month')).toEqual([
            '2026-10',
        ]);
        expect(await reader.payload(DOMAIN, 'month', '2026-11')).toBeNull();
        expect(await reader.read(DOMAIN, 'month', '2026-11')).toBeNull();
    });

    it('сборка квартала из месячных снапшотов предварительный месяц не видит', async () => {
        const { job, composer } = makeJob();
        await job.execute(
            closedData('2026-10', '2026-10-01', '2026-10-31'),
            NOW,
        );
        await job.execute(
            closedData('2026-12', '2026-12-01', '2026-12-31'),
            NOW,
        );
        await job.execute(preliminaryData(), NOW);
        const quarter = await composer.compose(
            {
                domain: DOMAIN,
                kind: 'quarter',
                periodKey: '2026-Q4',
                from: '2026-10-01',
                to: '2026-12-31',
                requestKey: buildOwnerReportKey(DOMAIN, 'quarter', '2026-Q4'),
            },
            NOW,
        );
        // Ноябрь есть только как предварительный — значит, месяца для квартала нет.
        expect(quarter).toBeNull();
    });

    it('выпуск по расписанию берёт не предварительный, а собирает финальный отчёт месяца', async () => {
        const { job, reader, store, cache } = makeJob();
        await job.execute(preliminaryData(), NOW);
        const source = new OwnerReportSourceService(reader, job);

        const report = await source.get(
            { domain: DOMAIN, kind: 'month', periodKey: '2026-11' },
            false,
            new Date('2026-12-02T06:05:00Z'),
        );

        expect(report.preliminary).toBe(false);
        expect(report.to).toBe('2026-11-30');
        expect(report.text.title).toBe(
            'Управленческий отчёт по отделу продаж за месяц',
        );
        expect(store.upsert).toHaveBeenCalledTimes(1);
        expect(cache.setJson).toHaveBeenLastCalledWith(
            buildOwnerReportKey(DOMAIN, 'month', '2026-11'),
            { status: 'ready', data: report },
            30 * 24 * 60 * 60,
        );
        const payload = store.records[0].payload as Record<string, unknown>;
        expect(payload.to).toBe('2026-11-30');
        expect('preliminary' in payload).toBe(false);
    });
});
