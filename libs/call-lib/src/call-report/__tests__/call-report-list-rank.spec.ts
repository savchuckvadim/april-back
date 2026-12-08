import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import { ETimeZone } from '@lib/shared/lib/date';
import { rankCallListRecords } from '../services/call-report-list-rank';

/**
 * Привязка отчёта к звонку: запись, сделанная после начала звонка,
 * выигрывает у более ранней (решение владельца 08.12.2026). Звонок —
 * 14.09.2026 в 12:00 по Москве; даты записей без пояса — московские часы.
 */
const CALL_AT = Date.parse('2026-09-14T09:00:00Z');
const MOSCOW = ETimeZone.EUROPE_MOSCOW;
const CALLER = '622';

/** Запись «ОП История»: тот же клиент, тип «Звонок», тот же менеджер. */
function record(
    id: string,
    eventDate: string | null,
    extra: Partial<SalesListRecord> = {},
): SalesListRecord {
    return {
        id,
        listCode: 'sales_history',
        name: '',
        createdAt: null,
        eventDate,
        eventTypeCode: 'call',
        eventTypeName: null,
        eventActionCode: null,
        eventActionName: null,
        responsibleId: CALLER,
        crmRefs: ['D_601'],
        fields: [],
        ...extra,
    };
}

const rank = (records: SalesListRecord[]) =>
    rankCallListRecords({
        records,
        crmRefs: new Set(['D_601']),
        callAt: CALL_AT,
        portalTz: MOSCOW,
        callerId: CALLER,
        callType: 'call',
    });

const orderOf = (records: SalesListRecord[]): string[] => {
    const result = rank(records);
    return [result.best, ...result.rest]
        .filter((item): item is SalesListRecord => item !== null)
        .map(item => item.id);
};

describe('rankCallListRecords: запись после начала звонка', () => {
    it('отчёт через два часа после звонка выигрывает у записи за час до него, хотя та ближе', () => {
        const result = rank([
            record('before', '14.09.2026 11:00:00'),
            record('after', '14.09.2026 14:00:00'),
        ]);
        expect(result.best?.id).toBe('after');
        expect(result.rest.map(item => item.id)).toEqual(['before']);
        expect(result.status).toBe('confirmed');
    });

    it('отчёт на следующий день (через 21 час) выигрывает у записи за 8 часов до звонка', () => {
        const result = rank([
            record('evening-plan', '14.09.2026 04:00:00'),
            record('next-day', '15.09.2026 09:00:00'),
        ]);
        expect(result.best?.id).toBe('next-day');
        expect(result.status).toBe('confirmed');
    });

    it('из нескольких записей после звонка — ближайшая', () => {
        expect(
            orderOf([
                record('later', '14.09.2026 15:00:00'),
                record('before', '14.09.2026 11:55:00'),
                record('report', '14.09.2026 12:10:00'),
            ]),
        ).toEqual(['report', 'later', 'before']);
    });

    it('запись в секунду начала звонка — уже «после»', () => {
        expect(
            orderOf([
                record('before', '14.09.2026 11:59:59'),
                record('at-start', '14.09.2026 12:00:00'),
            ]),
        ).toEqual(['at-start', 'before']);
    });

    it('тип события и ответственный важнее, чем «после звонка»', () => {
        expect(
            orderOf([
                record('after-untyped', '14.09.2026 12:10:00', {
                    eventTypeCode: 'presentation',
                }),
                record('before-typed', '14.09.2026 11:00:00'),
            ]),
        ).toEqual(['before-typed', 'after-untyped']);
        expect(
            orderOf([
                record('after-foreign', '14.09.2026 12:10:00', {
                    responsibleId: '700',
                }),
                record('before-mine', '14.09.2026 11:00:00'),
            ]),
        ).toEqual(['before-mine', 'after-foreign']);
    });

    it('запись позже окна «того же события» (через двое суток) не лучше записи за минуту до звонка', () => {
        const result = rank([
            record('far-after', '16.09.2026 14:00:00'),
            record('minute-before', '14.09.2026 11:59:00'),
        ]);
        expect(result.best?.id).toBe('minute-before');
        expect(result.status).toBe('confirmed');
    });

    it('записей после звонка нет — как раньше, ближайшая из более ранних', () => {
        const result = rank([
            record('yesterday', '13.09.2026 18:00:00'),
            record('morning', '14.09.2026 09:30:00'),
        ]);
        expect(result.best?.id).toBe('morning');
        expect(result.status).toBe('confirmed');
    });

    it('запись только с датой: день звонка и следующий — «после», вчерашний — нет', () => {
        expect(
            orderOf([
                record('hour-before', '14.09.2026 11:00:00'),
                record('same-day', '14.09.2026'),
            ]),
        ).toEqual(['same-day', 'hour-before']);
        expect(
            orderOf([
                record('hour-before', '14.09.2026 11:00:00'),
                record('next-day', '15.09.2026'),
            ]),
        ).toEqual(['next-day', 'hour-before']);
        expect(
            orderOf([
                record('yesterday', '13.09.2026'),
                record('hour-before', '14.09.2026 11:00:00'),
            ]),
        ).toEqual(['hour-before', 'yesterday']);
    });

    it('дата создания в ISO со смещением — момент абсолютный: через полчаса после звонка — «после»', () => {
        expect(
            orderOf([
                record('ten-before', '14.09.2026 11:50:00'),
                record('created-after', null, {
                    createdAt: '2026-09-14T09:30:00Z',
                }),
            ]),
        ).toEqual(['created-after', 'ten-before']);
    });

    it('запись без даты — последняя, «после» не считается', () => {
        const result = rank([
            record('no-date', null),
            record('before', '14.09.2026 11:00:00'),
        ]);
        expect(result.best?.id).toBe('before');
        expect(result.rest.map(item => item.id)).toEqual(['no-date']);
    });
});
