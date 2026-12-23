import { ETimeZone } from '@lib/shared/lib/date';
import { kpiTaskFactRowOf } from '../../task-store/lib/task-store-row.mapper';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import {
    countReportTasksOverdue,
    reportOverdueStoreRange,
    reportResponsibleIds,
    reportTaskRowOfFact,
} from '../lib/report-tasks-overdue-store.util';
import {
    isReportTaskOverdue,
    reportTaskRowOf,
} from '../lib/report-tasks-overdue.util';

const TZ = ETimeZone.EUROPE_MOSCOW;
const NOW = new Date('2026-12-23T07:00:00Z').valueOf();

/** Задача, как её отдаёт Битрикс (camelCase, московское смещение). */
const raw = (patch: Record<string, unknown>): Record<string, unknown> => ({
    id: '101',
    groupId: '89',
    responsibleId: '7',
    realStatus: '2',
    createdDate: '2026-12-01T10:00:00+03:00',
    deadline: '2026-12-10T18:00:00+03:00',
    closedDate: null,
    changedDate: '2026-12-01T10:00:00+03:00',
    ...patch,
});

/**
 * Одна и та же задача — строкой Битрикса (`reportTaskRowOf`) и строкой
 * базы, как её записала загрузка (`kpiTaskFactRowOf` → `reportTaskRowOfFact`):
 * правило `isReportTaskOverdue` обязано дать одно и то же.
 */
describe('«Просрочено (задачи)» из базы — то же правило, что у Битрикса', () => {
    it.each([
        [
            'закрыта вовремя',
            {
                realStatus: '5',
                closedDate: '2026-12-10T17:00:00+03:00',
            },
            false,
        ],
        [
            'закрыта позже срока',
            { realStatus: '5', closedDate: '2026-12-11T09:00:00+03:00' },
            true,
        ],
        [
            '«ждёт контроля» позже срока',
            { realStatus: '4', closedDate: '2026-12-12T09:00:00+03:00' },
            true,
        ],
        [
            'открыта, срок ещё не наступил',
            { deadline: '2026-12-25T18:00:00+03:00' },
            false,
        ],
        ['открыта после срока', {}, true],
        ['без срока', { deadline: null }, false],
        [
            'закрыта без даты закрытия',
            { realStatus: '5', closedDate: null },
            false,
        ],
        [
            'переоткрыта (дата закрытия осталась)',
            { realStatus: '3', closedDate: '2026-12-11T09:00:00+03:00' },
            true,
        ],
    ])('%s', (_name, patch, overdue) => {
        const bitrixRow = reportTaskRowOf(raw(patch), TZ);
        const fact = kpiTaskFactRowOf(raw(patch), TZ);
        expect(bitrixRow).not.toBeNull();
        expect(fact).not.toBeNull();
        if (!bitrixRow || !fact) return;
        expect(reportTaskRowOfFact(fact)).toEqual(bitrixRow);
        expect(isReportTaskOverdue(bitrixRow, NOW)).toBe(overdue);
        expect(isReportTaskOverdue(reportTaskRowOfFact(fact), NOW)).toBe(
            overdue,
        );
    });

    it('счёт по сотрудникам: у каждого из выборки (нет задач — 0), чужие ответственные мимо', () => {
        const fact = (id: number, patch: Record<string, unknown>) => {
            const row = kpiTaskFactRowOf(raw({ id: String(id), ...patch }), TZ);
            if (!row) throw new Error('строка не разобрана');
            return row;
        };
        const counts = countReportTasksOverdue(
            ['7', '8'],
            [
                fact(1, {}),
                fact(2, {
                    realStatus: '5',
                    closedDate: '2026-12-11T09:00:00+03:00',
                }),
                fact(3, { deadline: '2026-12-25T18:00:00+03:00' }),
                fact(4, { responsibleId: '99' }),
            ],
            NOW,
        );
        expect(counts).toEqual(
            new Map([
                ['7', 2],
                ['8', 0],
            ]),
        );
        expect(reportResponsibleIds(['7', 'x', '0', '12'])).toEqual([7, 12]);
    });
});

describe('границы периода для базы — по поясу портала', () => {
    const period = normalizeReportPeriod('2026-12-01', '2026-12-31');

    it.each([
        [
            'Москва (+03)',
            ETimeZone.EUROPE_MOSCOW,
            '2026-11-30T21:00:00.000Z',
            '2026-12-31T21:00:00.000Z',
        ],
        [
            'Новосибирск (+07)',
            ETimeZone.ASIA_NOVOSIBIRSK,
            '2026-11-30T17:00:00.000Z',
            '2026-12-31T17:00:00.000Z',
        ],
        [
            'Иркутск (+08)',
            ETimeZone.ASIA_IRKUTSK,
            '2026-11-30T16:00:00.000Z',
            '2026-12-31T16:00:00.000Z',
        ],
    ])(
        '%s: [00:00 первого дня, 00:00 дня после конца)',
        (_name, tz, from, to) => {
            const range = reportOverdueStoreRange(period, tz);
            expect(range.deadlineFrom?.toISOString()).toBe(from);
            expect(range.deadlineTo?.toISOString()).toBe(to);
        },
    );

    it('легаси-период (DD.MM.YYYY, конец уже исключительный) — те же границы', () => {
        const legacy = normalizeReportPeriod('01.12.2026', '01.01.2027');
        expect(reportOverdueStoreRange(legacy, ETimeZone.ASIA_IRKUTSK)).toEqual(
            reportOverdueStoreRange(period, ETimeZone.ASIA_IRKUTSK),
        );
    });
});
