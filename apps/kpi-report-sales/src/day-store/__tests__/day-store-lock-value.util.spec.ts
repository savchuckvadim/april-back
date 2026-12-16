import { DAY_STORE_LOCK_KIND } from '../constants/day-store.const';
import {
    describeLockHolder,
    formatLockValue,
    parseLockValue,
} from '../lib/day-store-lock-value.util';

const STARTED = new Date('2026-12-16T05:54:46.000Z');

describe('значение замка записи портала', () => {
    it('вид, начало и токен туда и обратно', () => {
        const value = formatLockValue(
            { kind: DAY_STORE_LOCK_KIND.callsTopUp, startedAt: STARTED },
            '3f1e-uuid',
        );
        expect(value).toBe(`calls_topup|${STARTED.getTime()}|3f1e-uuid`);
        expect(parseLockValue(value)).toEqual({
            kind: DAY_STORE_LOCK_KIND.callsTopUp,
            startedAt: STARTED,
        });
    });

    it.each([
        ['старый uuid без вида', '0b8a4c62-3f1e-4d2a-9c55-1d2e3f4a5b6c'],
        ['неизвестный вид', `vacuum|${STARTED.getTime()}|uuid`],
        ['начало не число', 'topup|вчера|uuid'],
        ['нет токена', `topup|${STARTED.getTime()}|`],
        ['лишние части', `topup|${STARTED.getTime()}|uuid|ещё`],
    ])('чужой формат (%s) — держатель неизвестен', (_title, value) => {
        expect(parseLockValue(value)).toBeNull();
    });

    it('держатель словами: вид и сколько уже идёт (часы назад не уходят в минус)', () => {
        const holder = {
            kind: DAY_STORE_LOCK_KIND.backfill,
            startedAt: STARTED,
        };
        expect(
            describeLockHolder(holder, new Date(STARTED.getTime() + 42_400)),
        ).toBe('загрузка истории, идёт 42 с');
        expect(
            describeLockHolder(holder, new Date(STARTED.getTime() - 5_000)),
        ).toBe('загрузка истории, идёт 0 с');
    });
});
