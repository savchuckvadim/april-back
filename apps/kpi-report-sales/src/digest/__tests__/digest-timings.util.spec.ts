import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import {
    emptyDigestTasksStats,
    formatDigestTimings,
    stopwatch,
} from '../lib/digest-timings.util';

/** Строка замера этапов генерации дайджеста — одна на генерацию. */
describe('formatDigestTimings', () => {
    it('этапы, источники и счётчики задач — одной строкой с тегом, порталом и днём', () => {
        const line = formatDigestTimings(
            'garantservisvoronezh.bitrix24.ru',
            '2026-12-16' as IsoDate,
            {
                records: { ms: 1840, source: KPI_DIGEST_SOURCES.bitrix },
                calls: { ms: 12, source: KPI_DIGEST_SOURCES.store },
                tasks: { ms: 9310, tasks: 412, history: 118 },
                overdueMs: 2205,
                presentationsMs: 640,
                totalMs: 14020,
            },
        );

        expect(line).toBe(
            '[digest] garantservisvoronezh.bitrix24.ru 2026-12-16: ' +
                'записи 1840 мс (Битрикс), звонки 12 мс (хранилище), ' +
                'задачи 9310 мс (задач 412, история 118), просрочки 2205 мс, ' +
                'презентации 640 мс, всего 14020 мс',
        );
    });

    it('кэш — своим словом; секундомер не уходит в минус; счётчики задач с нуля', () => {
        const line = formatDigestTimings(
            'a.bitrix24.ru',
            '2026-12-16' as IsoDate,
            {
                records: { ms: 3, source: KPI_DIGEST_SOURCES.cache },
                calls: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
                tasks: { ms: 0, ...emptyDigestTasksStats() },
                overdueMs: 0,
                presentationsMs: 1,
                totalMs: 6,
            },
        );

        expect(line).toContain('записи 3 мс (кэш), звонки 1 мс (кэш)');
        expect(line).toContain('задачи 0 мс (задач 0, история 0)');
        expect(stopwatch()()).toBeGreaterThanOrEqual(0);
    });
});
