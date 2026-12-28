import { hasDoneInWindow } from '../lib/ss-restore.util';

describe('ss-restore: «Состоялся» рядом с закрытием задачи', () => {
    // окно ±2 дня, портальное время
    const closed = '2026-05-12T10:00:00+03:00';

    it('находит «Состоялся» в пределах окна', () => {
        expect(hasDoneInWindow(closed, ['13.05.2026 09:00:00'])).toBe(true);
    });

    it('не находит за пределами окна', () => {
        expect(hasDoneInWindow(closed, ['16.05.2026 10:00:01'])).toBe(false);
    });

    it('границы включительно', () => {
        expect(hasDoneInWindow(closed, ['14.05.2026 10:00:00'])).toBe(true);
        expect(hasDoneInWindow(closed, ['10.05.2026 10:00:00'])).toBe(true);
    });

    it('битые даты не матчатся', () => {
        expect(hasDoneInWindow(closed, ['мусор'])).toBe(false);
        expect(hasDoneInWindow('мусор', ['13.05.2026 09:00:00'])).toBe(false);
    });
});
