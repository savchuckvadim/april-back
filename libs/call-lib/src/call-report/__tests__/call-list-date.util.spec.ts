import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    listDateLabel,
    listDateTimeLabel,
    listMoment,
    recordMoment,
    recordTimeRaw,
} from '../services/call-list-date.util';

const MOSCOW = ETimeZone.EUROPE_MOSCOW;
const IRKUTSK = ETimeZone.ASIA_IRKUTSK;

/** Абсолютный момент по UTC — ожидания не зависят от пояса машины. */
const utc = (iso: string): number => Date.parse(`${iso}Z`);

describe('даты списков отчётности: момент строки даты', () => {
    it('русский формат без пояса — часы портала: Москва +3, Иркутск +8', () => {
        const raw = '30.11.2026 09:52:53';
        expect(listMoment(raw, MOSCOW)).toBe(utc('2026-11-30T06:52:53'));
        expect(listMoment(raw, IRKUTSK)).toBe(utc('2026-11-30T01:52:53'));
    });

    it('секунды и время необязательны: «чч:мм» и только дата — полночь портала', () => {
        expect(listMoment('30.11.2026 09:52', MOSCOW)).toBe(
            utc('2026-11-30T06:52:00'),
        );
        expect(listMoment('30.11.2026', MOSCOW)).toBe(
            utc('2026-11-29T21:00:00'),
        );
    });

    it('ISO без пояса — тоже часы портала; только дата — полночь портала', () => {
        expect(listMoment('2026-11-30T09:52:53', MOSCOW)).toBe(
            utc('2026-11-30T06:52:53'),
        );
        expect(listMoment('2026-11-30 09:52:53', IRKUTSK)).toBe(
            utc('2026-11-30T01:52:53'),
        );
        expect(listMoment('2026-11-30', MOSCOW)).toBe(
            utc('2026-11-29T21:00:00'),
        );
    });

    it('ISO со смещением — момент абсолютный, пояс портала не применяется', () => {
        const expected = utc('2026-11-30T06:52:53');
        expect(listMoment('2026-11-30T09:52:53+03:00', IRKUTSK)).toBe(expected);
        expect(listMoment('2026-11-30T06:52:53Z', MOSCOW)).toBe(expected);
        expect(listMoment('2026-11-30T06:52:53.000Z', IRKUTSK)).toBe(expected);
        expect(listMoment('2026-11-30T09:52:53+0300', MOSCOW)).toBe(expected);
    });

    it('не дата и пусто — null', () => {
        expect(listMoment('завтра', MOSCOW)).toBeNull();
        expect(listMoment('', MOSCOW)).toBeNull();
        expect(listMoment(null, MOSCOW)).toBeNull();
        expect(listMoment(undefined, MOSCOW)).toBeNull();
    });
});

describe('даты списков отчётности: момент и подписи записи', () => {
    const record: SalesListRecord = {
        id: '1',
        listCode: 'sales_history',
        name: '',
        createdAt: '30.11.2026 09:52:53',
        eventDate: '30.11.2026 09:52:53',
        eventTypeCode: 'call',
        eventTypeName: 'Звонок',
        eventActionCode: 'done',
        eventActionName: 'Состоялся',
        responsibleId: '17',
        crmRefs: ['D_100'],
        fields: [],
    };

    it('момент записи — дата события в поясе портала', () => {
        expect(recordMoment(record, MOSCOW)).toBe(utc('2026-11-30T06:52:53'));
    });

    it('дата события не разобралась — берётся дата создания', () => {
        const broken = {
            ...record,
            eventDate: 'нет',
            createdAt: '30.11.2026 10:00:00',
        };
        expect(recordTimeRaw(broken)).toBe('30.11.2026 10:00:00');
        expect(recordMoment(broken, MOSCOW)).toBe(utc('2026-11-30T07:00:00'));
        expect(recordMoment({ ...broken, createdAt: null }, MOSCOW)).toBeNull();
    });

    it('подписи — как в списке, без пересчёта поясов', () => {
        expect(listDateLabel('30.11.2026 09:52:53')).toBe('30.11.2026');
        expect(listDateTimeLabel('30.11.2026 09:52:53')).toBe(
            '30.11.2026 09:52',
        );
        expect(listDateTimeLabel('2026-11-30T09:52:53+03:00')).toBe(
            '30.11.2026 09:52',
        );
        expect(listDateTimeLabel('30.11.2026')).toBe('30.11.2026');
        expect(listDateLabel('нет')).toBeNull();
        expect(listDateTimeLabel(null)).toBeNull();
    });
});
