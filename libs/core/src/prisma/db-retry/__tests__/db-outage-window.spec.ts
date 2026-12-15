import { DbOutageWindow } from '../db-outage-window';

describe('DbOutageWindow — общее окно сбоя базы', () => {
    const MAX_WAIT = 20_000;
    const T0 = 1_000_000;

    it('первая ошибка открывает окно, следующие ждут до того же момента', () => {
        const window = new DbOutageWindow(MAX_WAIT);

        expect(window.noteFailure(T0)).toEqual({
            waitUntil: T0 + MAX_WAIT,
            opened: true,
        });
        expect(window.noteFailure(T0 + 15_000)).toEqual({
            waitUntil: T0 + MAX_WAIT,
            opened: false,
        });
    });

    it('успех закрывает окно и отдаёт итог сбоя; без сбоя итога нет', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        expect(window.noteSuccess(T0)).toBeNull();

        window.noteFailure(T0);
        window.noteWaiting();
        window.noteWaiting();

        expect(window.noteSuccess(T0 + 9_300)).toEqual({
            lastedMs: 9_300,
            waited: 2,
        });
        expect(window.noteSuccess(T0 + 9_400)).toBeNull();
    });

    it('после закрытия новая ошибка — новый сбой с новым отсчётом', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        window.noteFailure(T0);
        window.noteWaiting();
        window.noteSuccess(T0 + 1_000);

        expect(window.noteFailure(T0 + 2_000)).toEqual({
            waitUntil: T0 + 2_000 + MAX_WAIT,
            opened: true,
        });
        expect(window.noteSuccess(T0 + 3_000)).toEqual({
            lastedMs: 1_000,
            waited: 0,
        });
    });

    it('ошибки идут подряд дольше времени ожидания — окно не продлевается', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        window.noteFailure(T0);
        for (let t = T0 + 5_000; t <= T0 + 60_000; t += 5_000) {
            expect(window.noteFailure(t)).toEqual({
                waitUntil: T0 + MAX_WAIT,
                opened: false,
            });
        }
    });

    it('давняя незакрытая ошибка не лишает новый сбой ожидания', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        window.noteFailure(T0);

        const later = T0 + 60_000;
        expect(window.noteFailure(later)).toEqual({
            waitUntil: later + MAX_WAIT,
            opened: true,
        });
    });

    it('waitUntil: срок ожидания, пока идёт сбой; иначе null', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        expect(window.waitUntil(T0)).toBeNull();

        window.noteFailure(T0);
        expect(window.waitUntil(T0 + 1)).toBe(T0 + MAX_WAIT);
        expect(window.waitUntil(T0 + MAX_WAIT - 1)).toBe(T0 + MAX_WAIT);
        // время ожидания вышло — ждать больше нечего
        expect(window.waitUntil(T0 + MAX_WAIT)).toBeNull();

        window.noteSuccess(T0 + MAX_WAIT + 1);
        expect(window.waitUntil(T0 + MAX_WAIT + 2)).toBeNull();
    });

    it('об исчерпанном ожидании сообщает один раз за сбой', () => {
        const window = new DbOutageWindow(MAX_WAIT);
        expect(window.shouldReportExhausted(T0)).toBe(false);

        window.noteFailure(T0);
        expect(window.shouldReportExhausted(T0 + 19_999)).toBe(false);
        expect(window.shouldReportExhausted(T0 + 20_000)).toBe(true);
        expect(window.shouldReportExhausted(T0 + 25_000)).toBe(false);

        window.noteSuccess(T0 + 30_000);
        window.noteFailure(T0 + 31_000);
        expect(window.shouldReportExhausted(T0 + 51_000)).toBe(true);
    });
});
