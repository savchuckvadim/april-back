import { ReportResultCacheService } from '../cache/report-result-cache.service';
import type { KpiReportResultTarget } from '../cache/kpi-report-result.writer';
import { KPI_REPORT_PARTIAL_TTL_SECONDS } from '../constants/report-progressive.const';
import { resolveReportViewOptions } from '../lib/report-view-options';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';
import { KpiReportPartials } from '../use-cases/kpi-report-partials';

/*
 * Промежуточные ответы расчёта KPI-отчёта: конверт `partial` с коротким TTL
 * в ключ итога и только потом — слушатель; ready не пишется никогда (П19);
 * у обычной задачи при «Пересчитать» промежуточный не пишется поверх;
 * без слушателя (нет progressive) — ничего; сбой — не роняет расчёт.
 */

const DOMAIN = 'example.bitrix24.ru';
const TARGET: KpiReportResultTarget = {
    domain: DOMAIN,
    view: resolveReportViewOptions(),
    period: normalizeReportPeriod('2026-12-01', '2026-12-23'),
    departament: [{ ID: '1', NAME: 'И', LAST_NAME: 'И' }] as never,
    source: { dayStore: true, fromStore: true },
};
const PARTIAL: KpiReportPartialResult = {
    report: [{ id: 1 }] as unknown as ReportData[],
    dataAsOf: '2026-12-23T06:31:00.000Z',
    pending: [],
};

interface AppCacheWrite {
    key: string;
    data: { status: string; data: unknown };
    ttlSeconds: number;
}

const setup = () => {
    const order: string[] = [];
    const appCache = {
        set: jest.fn((write: AppCacheWrite) => {
            order.push(`cache ${write.data.status}`);
            return Promise.resolve();
        }),
    };
    const listener = jest.fn(() => {
        order.push('listener');
        return Promise.resolve();
    });
    const logger = { warn: jest.fn() };
    const cache = new ReportResultCacheService(appCache as never);
    return { appCache, listener, logger, cache, order };
};

describe('KpiReportPartials', () => {
    it('конверт partial с коротким TTL в ключ итога (хвост ds), затем слушатель; ready не пишется', async () => {
        const { appCache, listener, logger, cache, order } = setup();
        const partials = new KpiReportPartials(cache, TARGET, listener, logger);

        await partials.publish(PARTIAL);

        expect(partials.enabled).toBe(true);
        expect(order).toEqual(['cache partial', 'listener']);
        const [[write]] = appCache.set.mock.calls;
        expect(write).toMatchObject({
            app: 'kpi-report',
            domain: DOMAIN,
            key: 'v3:result:2026-12-01_2026-12-23:1:ds',
            ttlSeconds: KPI_REPORT_PARTIAL_TTL_SECONDS,
            data: { status: 'partial', data: PARTIAL },
        });
        expect(KPI_REPORT_PARTIAL_TTL_SECONDS).toBe(600);
        expect(listener).toHaveBeenCalledWith(PARTIAL, expect.any(Date));
    });

    it('слушатель получает ровно время, записанное в конверт (WS и опрос — одна запись)', async () => {
        const { appCache, listener, logger, cache } = setup();
        const partials = new KpiReportPartials(cache, TARGET, listener, logger);

        await partials.publish(PARTIAL);

        const [[write]] = appCache.set.mock.calls as unknown as [
            [{ data: { generatedAt: string } }],
        ];
        const [[, writtenAt]] = listener.mock.calls as unknown as [
            [KpiReportPartialResult, Date],
        ];
        expect(writtenAt).toBeInstanceOf(Date);
        expect(writtenAt.toISOString()).toBe(write.data.generatedAt);
    });

    it('без слушателя (клиент без progressive) — выключен: ни конверта, ни отправки', async () => {
        const { appCache, cache, logger } = setup();
        const partials = new KpiReportPartials(
            cache,
            TARGET,
            undefined,
            logger,
        );

        await partials.publish(PARTIAL);

        expect(partials.enabled).toBe(false);
        expect(appCache.set).not.toHaveBeenCalled();
    });

    it('обычная задача, по ключу идёт «Пересчитать»: промежуточный не пишется поверх', async () => {
        const { appCache, listener, logger, cache } = setup();
        const partials = new KpiReportPartials(
            cache.guarded(() => Promise.resolve(true)),
            TARGET,
            listener,
            logger,
        );

        await partials.publish(PARTIAL);

        expect(appCache.set).not.toHaveBeenCalled();
    });

    it('сбой записи — предупреждение, расчёт не падает', async () => {
        const { appCache, listener, logger, cache } = setup();
        appCache.set.mockRejectedValueOnce(new Error('Redis недоступен'));
        const partials = new KpiReportPartials(cache, TARGET, listener, logger);

        await expect(partials.publish(PARTIAL)).resolves.toBeUndefined();

        expect(listener).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('промежуточный ответ не отправлен'),
        );
    });
});
