import {
    isDeltaCursorLost,
    isDeltaDue,
    minuteSlot,
    nightlyPassKind,
    passSkipReason,
    resolvePassKind,
} from '../lib/task-store-plan.util';
import { GROUP, syncState } from './task-store.fixture';

const NOW = new Date('2026-12-24T00:30:00Z'); // четверг 03:30 МСК
const THURSDAY = 4;
const SUNDAY = 7;

describe('nightlyPassKind (что делать ночью)', () => {
    it('обычная ночь со свежей полной — перечитка открытых', () => {
        expect(nightlyPassKind(syncState(), THURSDAY, NOW)).toBe('open-reload');
    });

    it('полной загрузки нет (или нет строки) — полная', () => {
        expect(nightlyPassKind(null, THURSDAY, NOW)).toBe('full-reload');
        expect(
            nightlyPassKind(syncState({ fullLoadedAt: null }), THURSDAY, NOW),
        ).toBe('full-reload');
    });

    it('ночь на воскресенье — полная', () => {
        expect(nightlyPassKind(syncState(), SUNDAY, NOW)).toBe('full-reload');
    });

    it('полная старше 7 суток — полная; ровно 7 суток — ещё открытые', () => {
        const week = 7 * 24 * 60 * 60 * 1000;
        expect(
            nightlyPassKind(
                syncState({ fullLoadedAt: new Date(NOW.getTime() - week - 1) }),
                THURSDAY,
                NOW,
            ),
        ).toBe('full-reload');
        expect(
            nightlyPassKind(
                syncState({ fullLoadedAt: new Date(NOW.getTime() - week) }),
                THURSDAY,
                NOW,
            ),
        ).toBe('open-reload');
    });

    it('днём дочитка упёрлась в предохранитель (курсор сброшен) — ночью полная, даже если последняя ошибка уже другая или статус ok', () => {
        const lost = (patch = {}) =>
            syncState({ cursorChangedAt: null, ...patch });
        expect(nightlyPassKind(lost(), THURSDAY, NOW)).toBe('full-reload');
        expect(
            nightlyPassKind(
                lost({ status: 'error', error: 'OPERATION_TIME_LIMIT' }),
                THURSDAY,
                NOW,
            ),
        ).toBe('full-reload');
        // Кнопка «открытые» в админке поставила ok — метка всё равно жива.
        expect(
            nightlyPassKind(lost({ status: 'ok', error: null }), THURSDAY, NOW),
        ).toBe('full-reload');
        const otherError = syncState({
            status: 'error',
            error: 'Битрикс: таймаут',
        });
        expect(nightlyPassKind(otherError, THURSDAY, NOW)).toBe('open-reload');
    });

    it('«курсор отстал» — только при полной загрузке без курсора', () => {
        expect(isDeltaCursorLost(syncState({ cursorChangedAt: null }))).toBe(
            true,
        );
        expect(isDeltaCursorLost(syncState())).toBe(false);
        expect(
            isDeltaCursorLost(
                syncState({ fullLoadedAt: null, cursorChangedAt: null }),
            ),
        ).toBe(false);
        expect(isDeltaCursorLost(null)).toBe(false);
    });
});

describe('resolvePassKind и passSkipReason (решение воркера)', () => {
    it('ночью открытые → полная, если сменилась группа или полной нет; кнопка «открытые» — как есть', () => {
        const changed = syncState({ groupId: 41 });
        expect(resolvePassKind('open-reload', changed, GROUP, true)).toBe(
            'full-reload',
        );
        expect(resolvePassKind('open-reload', null, GROUP, true)).toBe(
            'full-reload',
        );
        expect(resolvePassKind('open-reload', syncState(), GROUP, true)).toBe(
            'open-reload',
        );
        expect(resolvePassKind('open-reload', changed, GROUP, false)).toBe(
            'open-reload',
        );
        expect(resolvePassKind('delta', changed, GROUP, true)).toBe('delta');
        const lost = syncState({ cursorChangedAt: null });
        expect(resolvePassKind('open-reload', lost, GROUP, true)).toBe(
            'full-reload',
        );
        expect(resolvePassKind('open-reload', lost, GROUP, false)).toBe(
            'open-reload',
        );
    });

    it('курсор отстал — дочитка (по расписанию и на входе) пропускается до полной перечитки', () => {
        expect(
            passSkipReason(
                'delta',
                syncState({ cursorChangedAt: null }),
                GROUP,
            ),
        ).toContain('курсор сброшен — дочитка не делается до полной перечитки');
        expect(
            passSkipReason(
                'full-reload',
                syncState({ cursorChangedAt: null }),
                GROUP,
            ),
        ).toBeNull();
    });

    it('дочитка без полной загрузки или при смене группы — пропуск с причиной; перечитки — всегда', () => {
        expect(passSkipReason('delta', null, GROUP)).toContain(
            'полной загрузки ещё не было',
        );
        expect(
            passSkipReason('delta', syncState({ groupId: 41 }), GROUP),
        ).toContain('сменилась группа обзвона (41 → 89)');
        expect(passSkipReason('delta', syncState(), GROUP)).toBeNull();
        expect(passSkipReason('full-reload', null, GROUP)).toBeNull();
        expect(passSkipReason('open-reload', null, GROUP)).toBeNull();
    });
});

describe('isDeltaDue (пора ли дочитка по интервалу)', () => {
    const at = new Date('2026-12-23T07:00:00Z');
    const minutesAgo = (minutes: number): Date =>
        new Date(at.getTime() - minutes * 60_000);

    it('с прошлой дочитки по расписанию прошёл интервал — пора; меньше — нет', () => {
        expect(isDeltaDue(syncState(), 15, at, minutesAgo(16))).toBe(true);
        expect(isDeltaDue(syncState(), 30, at, minutesAgo(16))).toBe(false);
    });

    it('дочитки на входе (свежие delta_at и updated_at) дочитку по расписанию не отодвигают', () => {
        const sync = syncState({
            deltaAt: minutesAgo(1),
            updatedAt: minutesAgo(1),
        });
        expect(isDeltaDue(sync, 15, at, minutesAgo(16))).toBe(true);
    });

    it('метки расписания нет (первый тик, Redis очищен) — пора', () => {
        expect(isDeltaDue(syncState(), 15, at, null)).toBe(true);
    });

    it('без полной загрузки или с отставшим курсором дочитки по расписанию нет', () => {
        expect(isDeltaDue(null, 15, at, null)).toBe(false);
        expect(
            isDeltaDue(syncState({ fullLoadedAt: null }), 15, at, null),
        ).toBe(false);
        expect(
            isDeltaDue(syncState({ cursorChangedAt: null }), 15, at, null),
        ).toBe(false);
    });

    it('тик пришёл на несколько секунд раньше интервала — всё равно пора', () => {
        const last = new Date(at.getTime() - 15 * 60_000 + 5_000);
        expect(isDeltaDue(syncState(), 15, at, last)).toBe(true);
    });

    it('слот — минута тика (UTC)', () => {
        expect(minuteSlot(new Date('2026-12-23T07:15:42.123Z'))).toBe(
            '2026-12-23T07:15',
        );
    });
});
