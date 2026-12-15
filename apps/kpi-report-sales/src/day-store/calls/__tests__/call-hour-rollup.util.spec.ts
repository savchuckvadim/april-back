import { aggregateRowsToCells } from '../../../airtime/lib/airtime-cell.util';
import type { VoximplantAirtimeRow } from '../../../airtime/types/airtime-statistic.type';
import { CALLING_TYPES } from '../../../report/types/calling-statistic.type';
import {
    CALL_BUCKET_FIELDS,
    rollupCallRows,
    totalCalls,
} from '../lib/call-hour-rollup.util';

const MOSCOW = 'april-garant.bitrix24.ru';
const NOVOSIBIRSK = 'alfacentr.bitrix24.ru';
const IRKUTSK = 'gsirk.bitrix24.ru';

let callId = 0;
const row = (
    start: string,
    duration: number,
    type: number,
    user: string | number | undefined = '7',
): VoximplantAirtimeRow => ({
    CALL_ID: `call-${(callId += 1)}`,
    PORTAL_USER_ID: user,
    CALL_DURATION: String(duration),
    CALL_START_DATE: start,
    CALL_TYPE: String(type),
});

/**
 * Старая статистика звонков на тех же строках: бакет — число строк
 * сотрудника с длительностью строго больше порога (у «все» порога нет).
 */
const legacyBucket = (
    rows: readonly VoximplantAirtimeRow[],
    userId: string,
    id: (typeof CALLING_TYPES)[number]['id'],
): number =>
    rows.filter(
        item =>
            String(item.PORTAL_USER_ID) === userId &&
            (id === 'all' || Number(item.CALL_DURATION) > id),
    ).length;

describe('rollupCallRows: свёртка телефонии по местным часам', () => {
    it('час и день — в поясе портала (Москва, Новосибирск, Иркутск)', () => {
        const rows = [row('2026-12-14T23:30:00+03:00', 10, 1)];
        const at = (domain: string) => {
            const [hour] = rollupCallRows(rows, domain).rows;
            return [hour.day, hour.hour];
        };
        expect(at(MOSCOW)).toEqual(['2026-12-14', 23]);
        expect(at(NOVOSIBIRSK)).toEqual(['2026-12-15', 3]);
        expect(at(IRKUTSK)).toEqual(['2026-12-15', 4]);
    });

    it('полночь: звонок ровно в 00:00 — первый час нового дня', () => {
        const { rows } = rollupCallRows(
            [
                row('2026-12-14T23:59:59+03:00', 5, 1),
                row('2026-12-15T00:00:00+03:00', 5, 1),
            ],
            MOSCOW,
        );
        expect(rows.map(item => [item.day, item.hour, item.callsAll])).toEqual([
            ['2026-12-14', 23, 1],
            ['2026-12-15', 0, 1],
        ]);
    });

    it('бакеты: «все» — любая строка (и 0 с), «> N с» — строго больше порога', () => {
        const durations = [0, 30, 31, 60, 61, 180, 181, 300, 301, 600, 601];
        const { rows } = rollupCallRows(
            durations.map(seconds =>
                row('2026-12-14T10:15:00+03:00', seconds, 1),
            ),
            MOSCOW,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toEqual(
            expect.objectContaining({
                callsAll: 11,
                calls30: 9,
                calls60: 7,
                calls180: 5,
                calls300: 3,
                calls600: 1,
            }),
        );
    });

    it('секунды: входящие — тип 2 и 3, исходящие — 1 и 4, прочие типы — никуда', () => {
        const { rows } = rollupCallRows(
            [
                row('2026-12-14T10:00:00+03:00', 100, 1),
                row('2026-12-14T10:01:00+03:00', 40, 4),
                row('2026-12-14T10:02:00+03:00', 70, 2),
                row('2026-12-14T10:03:00+03:00', 5, 3),
                row('2026-12-14T10:04:00+03:00', 900, 5),
            ],
            MOSCOW,
        );
        expect(rows[0]).toEqual(
            expect.objectContaining({
                secondsIn: 75,
                secondsOut: 140,
                callsAll: 5,
            }),
        );
    });

    it('совпадает со старыми правилами на одном наборе строк: бакеты статистики звонков и секунды эфира', () => {
        const rows = [
            row('2026-12-14T09:10:00+03:00', 0, 1, '7'),
            row('2026-12-14T09:20:00+03:00', 45, 1, '7'),
            row('2026-12-14T11:00:00+03:00', 200, 2, '7'),
            row('2026-12-14T12:00:00+03:00', 650, 4, '8'),
            row('2026-12-14T13:00:00+03:00', 31, 3, '8'),
            row('2026-12-14T14:00:00+03:00', 61, 5, '8'),
            row('2026-12-14T15:00:00+03:00', 0, 2, '8'),
        ];
        const stored = rollupCallRows(rows, MOSCOW).rows;
        const sum = (userId: number, field: keyof (typeof stored)[number]) =>
            stored
                .filter(item => item.userId === userId)
                .reduce((total, item) => total + Number(item[field]), 0);
        for (const userId of ['7', '8']) {
            for (const type of CALLING_TYPES) {
                expect(sum(Number(userId), CALL_BUCKET_FIELDS[type.id])).toBe(
                    legacyBucket(rows, userId, type.id),
                );
            }
        }
        // Эфир берёт строки с длительностью > 0 и делит по типу.
        const airtime = aggregateRowsToCells(
            rows.filter(item => Number(item.CALL_DURATION) > 0),
            [7, 8],
        );
        for (const userId of [7, 8]) {
            expect(sum(userId, 'secondsIn')).toBe(
                airtime.get(userId)?.incoming.seconds,
            );
            expect(sum(userId, 'secondsOut')).toBe(
                airtime.get(userId)?.outgoing.seconds,
            );
        }
    });

    it('строки без сотрудника и без времени не считаются, но учитываются в итоге', () => {
        const result = rollupCallRows(
            [
                row('2026-12-14T10:00:00+03:00', 10, 1, '0'),
                row('2026-12-14T10:00:00+03:00', 10, 1, ''),
                row('не дата', 10, 1),
                row('2026-12-14T10:00:00+03:00', 10, 1),
            ],
            MOSCOW,
        );
        expect(result.withoutUser).toBe(2);
        expect(result.withoutDate).toBe(1);
        expect(totalCalls(result.rows)).toBe(1);
    });

    it('строки — по дню, часу и сотруднику', () => {
        const { rows } = rollupCallRows(
            [
                row('2026-12-14T11:00:00+03:00', 1, 1, '8'),
                row('2026-12-14T10:00:00+03:00', 1, 1, '8'),
                row('2026-12-14T10:30:00+03:00', 1, 1, '7'),
            ],
            MOSCOW,
        );
        expect(rows.map(item => [item.hour, item.userId])).toEqual([
            [10, 7],
            [10, 8],
            [11, 8],
        ]);
    });

    it('эфир: звонок — длительность > 0 любого типа, секунды всех типов, входящие/исходящие — счёт и секунды; = старый эфир на тех же строках', () => {
        const rows = [
            row('2026-12-14T10:00:00+03:00', 0, 1, '7'),
            row('2026-12-14T10:05:00+03:00', 40, 1, '7'),
            row('2026-12-14T10:10:00+03:00', 70, 2, '7'),
            row('2026-12-14T10:15:00+03:00', 5, 3, '7'),
            row('2026-12-14T10:20:00+03:00', 30, 4, '7'),
            row('2026-12-14T10:25:00+03:00', 900, 5, '7'),
            row('2026-12-14T10:30:00+03:00', 0, 2, '7'),
        ];
        const [cell] = rollupCallRows(rows, MOSCOW).rows;
        expect(cell).toEqual(
            expect.objectContaining({
                callsAll: 7,
                callsAnswered: 5,
                secondsAll: 1045,
                callsIn: 2,
                secondsIn: 75,
                callsOut: 2,
                secondsOut: 70,
            }),
        );
        // Старый эфир берёт строки с длительностью > 0 (фильтр Битрикса).
        const legacy = aggregateRowsToCells(
            rows.filter(item => Number(item.CALL_DURATION) > 0),
            [7],
        ).get(7);
        expect(legacy).toEqual({
            callsCount: cell.callsAnswered,
            airtimeSeconds: cell.secondsAll,
            incoming: { count: cell.callsIn, seconds: cell.secondsIn },
            outgoing: { count: cell.callsOut, seconds: cell.secondsOut },
        });
    });
});
