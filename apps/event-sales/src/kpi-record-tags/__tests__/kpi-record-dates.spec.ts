import { localDayBounds, recordCreatedAt } from '../lib/kpi-record-dates';

/**
 * Даты записи для «Изменить признаки»: момент создания (окно 72 часа) не
 * зависит от пояса процесса и читается в поясе, в котором Битрикс отдал
 * DATE_CREATE; окно выборки копий — по местному дню записи, не по UTC.
 */
describe('recordCreatedAt', () => {
    it('со смещением — момент как есть', () => {
        expect(
            recordCreatedAt('2026-12-18T10:00:00+08:00', 'Europe/Moscow', null),
        ).toEqual(new Date('2026-12-18T02:00:00.000Z'));
    });

    it('без смещения и без личного пояса — пояс портала (Иркутск, UTC+8)', () => {
        expect(
            recordCreatedAt('18.12.2026 10:00:00', 'Asia/Irkutsk', null),
        ).toEqual(new Date('2026-12-18T02:00:00.000Z'));
    });

    it('личный пояс пользователя приложения (Москва) на иркутском портале — по нему', () => {
        // Битрикс отдал 05:00 по Москве — это 10:00 по Иркутску, не 05:00.
        expect(
            recordCreatedAt(
                '18.12.2026 05:00:00',
                'Asia/Irkutsk',
                'Europe/Moscow',
            ),
        ).toEqual(new Date('2026-12-18T02:00:00.000Z'));
    });

    it('незнакомый личный пояс — пояс портала; мусор и пусто — null', () => {
        expect(
            recordCreatedAt('18.12.2026 10:00:00', 'Asia/Irkutsk', 'Mars/Base'),
        ).toEqual(new Date('2026-12-18T02:00:00.000Z'));
        expect(recordCreatedAt('вчера', 'Asia/Irkutsk', null)).toBeNull();
        expect(recordCreatedAt(null, 'Asia/Irkutsk', null)).toBeNull();
    });
});

describe('localDayBounds', () => {
    it('раннее утро на восточном портале — местный день, а не вчерашний UTC', () => {
        // 22.12 07:30 по Иркутску = 21.12 23:30 UTC; окно — вокруг 22.12.
        expect(localDayBounds('22.12.2026 07:30:00')).toEqual({
            after: '2026-12-21',
            before: '2026-12-23',
        });
    });

    it('ISO-запись тоже по своему дню; переход месяца и года', () => {
        expect(localDayBounds('2027-01-01 00:10:00')).toEqual({
            after: '2026-12-31',
            before: '2027-01-02',
        });
    });

    it('нет даты — null', () => {
        expect(localDayBounds(null)).toBeNull();
        expect(localDayBounds('когда-то')).toBeNull();
    });
});
