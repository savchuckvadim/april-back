import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import type { DigestTasksStats } from '../types/digest-timings.type';
import {
    addDigestTasksSource,
    digestRunOf,
    digestUsersHash,
    emptyDigestTasksStats,
    formatDigestRun,
    formatDigestTimings,
    stopwatch,
} from '../lib/digest-timings.util';

const users = (ids: string[]) =>
    ids.map(id => ({ ID: id, NAME: '', LAST_NAME: '' }));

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

    it('источник частей задач (база/Битрикс) — в скобках задач и у просрочек', () => {
        const stats: DigestTasksStats = { tasks: 412, history: 3 };
        addDigestTasksSource(stats, 'база');
        addDigestTasksSource(stats, 'база');
        const line = formatDigestTimings(
            'garantservisvoronezh.bitrix24.ru',
            '2026-12-16' as IsoDate,
            {
                records: { ms: 1840, source: KPI_DIGEST_SOURCES.store },
                calls: { ms: 12, source: KPI_DIGEST_SOURCES.store },
                tasks: { ms: 41, ...stats },
                overdueMs: 7,
                overdueSource: 'база',
                presentationsMs: 640,
                totalMs: 2600,
            },
        );
        expect(line).toContain(
            'задачи 41 мс (задач 412, история 3, база), просрочки 7 мс (база), ',
        );
        addDigestTasksSource(stats, 'Битрикс');
        expect(stats.source).toBe('база, Битрикс');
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

    it('запуск в конце строки: выборка, хэш набора, сотрудников в задачах, причина, повтор', () => {
        const timings = {
            records: { ms: 3, source: KPI_DIGEST_SOURCES.cache },
            calls: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
            tasks: { ms: 0, ...emptyDigestTasksStats() },
            overdueMs: 0,
            presentationsMs: 1,
            totalMs: 6,
        };
        const run = digestRunOf(users(['42', '7', '7', 'x']), false);

        expect(
            formatDigestTimings(
                'a.bitrix24.ru',
                '2026-12-16' as IsoDate,
                timings,
                {
                    ...run,
                    tasksUsers: 118,
                },
            ),
        ).toMatch(
            /всего 6 мс; выборка 2 \(хэш [0-9a-f]{8}\), в задачах 118, запуск обычный$/,
        );
        expect(formatDigestRun(digestRunOf(users(['7', '42']), true, 2))).toBe(
            `выборка 2 (хэш ${run.usersHash}), запуск «Пересчитать», попытка 2`,
        );
    });
});

describe('digestUsersHash', () => {
    it('хэш итогового набора: порядок и дубли не важны, другая выборка — другой хэш', () => {
        expect(digestRunOf(users(['42', '7']), false).usersHash).toBe(
            digestRunOf(users(['7', '42', '42']), false).usersHash,
        );
        expect(digestUsersHash('7_42')).toHaveLength(8);
        expect(digestUsersHash('7_42')).not.toBe(digestUsersHash('7'));
    });
});

describe('formatDigestTimings: презентации', () => {
    const timings = {
        records: { ms: 3, source: KPI_DIGEST_SOURCES.cache },
        calls: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
        tasks: { ms: 0, ...emptyDigestTasksStats() },
        overdueMs: 0,
        presentationsMs: 4210,
        totalMs: 5000,
    };

    it('собраны — обращений к Битриксу и справочников из кэша; из кэша партиции — без пометки', () => {
        expect(
            formatDigestTimings('a.bitrix24.ru', '2026-12-16' as IsoDate, {
                ...timings,
                presentationsStats: { requests: 4, cached: 31 },
            }),
        ).toContain('презентации 4210 мс (обращений 4, из кэша 31), всего');
        expect(
            formatDigestTimings('a.bitrix24.ru', '2026-12-16' as IsoDate, {
                ...timings,
                presentationsStats: null,
            }),
        ).toContain('презентации 4210 мс, всего');
    });
});

describe('formatDigestTimings: готовая копия', () => {
    const base = {
        records: { ms: 3, source: KPI_DIGEST_SOURCES.cache },
        calls: { ms: 1, source: KPI_DIGEST_SOURCES.cache },
        tasks: { ms: 0, ...emptyDigestTasksStats() },
        overdueMs: 0,
        presentationsMs: 1,
        totalMs: 6,
    };

    it('сколько частей из кэша и возраст самой старой — в секундах', () => {
        const line = formatDigestTimings(
            'a.bitrix24.ru',
            '2026-12-22' as IsoDate,
            {
                ...base,
                copy: { parts: 30, fromCache: 28, oldestAgeMs: 14 * 60_000 },
            },
        );
        expect(line).toContain(
            'всего 6 мс, готовая копия: из кэша 28 из 30 частей, возраст до 840 с',
        );
    });

    it('из кэша ничего — без возраста', () => {
        const line = formatDigestTimings(
            'a.bitrix24.ru',
            '2026-12-22' as IsoDate,
            { ...base, copy: { parts: 4, fromCache: 0, oldestAgeMs: null } },
        );
        expect(line).toContain('готовая копия: из кэша 0 из 4 частей');
        expect(line).not.toContain('возраст');
    });

    it('дайджест по частям: когда ушли промежуточные ответы; не было — без пометки', () => {
        const sent = formatDigestTimings(
            'a.bitrix24.ru',
            '2026-12-23' as IsoDate,
            { ...base, partialsMs: [2100, 8000] },
        );
        expect(sent).toContain(
            'всего 6 мс, промежуточные ответы через 2100, 8000 мс',
        );

        const none = formatDigestTimings(
            'a.bitrix24.ru',
            '2026-12-23' as IsoDate,
            { ...base, partialsMs: [] },
        );
        expect(none).not.toContain('промежуточные');
    });
});
