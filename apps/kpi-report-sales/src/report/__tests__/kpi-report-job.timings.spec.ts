import { normalizeReportPeriod } from '../../shared/lib/date-util';
import { KpiReportJobTimings } from '../queue/kpi-report-job.timings';
import type { ReportData } from '../../shared/dto/kpi.dto';
import type { KpiReportPartialResult } from '../types/kpi-report-partial.type';

/*
 * Строка журнала задачи KPI-отчёта: «[report] <домен> <период>: первые
 * цифры за N мс (хранилище на ЧЧ:ММ | свежие), итог за M мс». Первые цифры —
 * первый промежуточный ответ (у задачи без них — сам итог), ЧЧ:ММ — местное
 * время портала.
 */

const PERIOD = normalizeReportPeriod('2026-12-01', '2026-12-23');
const STARTED_AT = Date.UTC(2026, 11, 23, 6, 40);
const ROWS = [] as ReportData[];
const STALE: KpiReportPartialResult = {
    report: ROWS,
    dataAsOf: '2026-12-23T06:31:00.000Z',
    pending: [],
};

describe('KpiReportJobTimings', () => {
    it('без промежуточных ответов: первые цифры — сам итог, свежие', () => {
        const timings = new KpiReportJobTimings(
            'example.bitrix24.ru',
            PERIOD,
            STARTED_AT,
        );

        expect(timings.line(STARTED_AT + 21_400)).toBe(
            '[report] example.bitrix24.ru 2026-12-01…2026-12-23: ' +
                'первые цифры за 21400 мс (свежие), итог за 21400 мс',
        );
    });

    it('цифры хранилища: время последней удачной дочитки — местное время портала', () => {
        const moscow = new KpiReportJobTimings(
            'example.bitrix24.ru',
            PERIOD,
            STARTED_AT,
        );
        moscow.partial(STALE, STARTED_AT + 2_100);

        expect(moscow.line(STARTED_AT + 48_000)).toBe(
            '[report] example.bitrix24.ru 2026-12-01…2026-12-23: ' +
                'первые цифры за 2100 мс (хранилище на 09:31), итог за 48000 мс',
        );

        const irkutsk = new KpiReportJobTimings(
            'gsirk.bitrix24.ru',
            PERIOD,
            STARTED_AT,
        );
        irkutsk.partial(STALE, STARTED_AT + 2_100);

        expect(irkutsk.line(STARTED_AT + 48_000)).toContain(
            '(хранилище на 14:31)',
        );
    });

    it('считается только первый промежуточный; колонки, которых ещё не было, — «без …»', () => {
        const timings = new KpiReportJobTimings(
            'example.bitrix24.ru',
            PERIOD,
            STARTED_AT,
        );
        timings.partial(
            { report: ROWS, dataAsOf: null, pending: ['tasks_overdue'] },
            STARTED_AT + 1_200,
        );
        timings.partial(STALE, STARTED_AT + 9_000);

        expect(timings.line(STARTED_AT + 20_000)).toBe(
            '[report] example.bitrix24.ru 2026-12-01…2026-12-23: ' +
                'первые цифры за 1200 мс (свежие, без tasks_overdue), итог за 20000 мс',
        );
    });
});
