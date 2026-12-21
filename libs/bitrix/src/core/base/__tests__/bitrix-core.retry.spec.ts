import { BitrixCore, TRANSIENT_BITRIX_STATUSES } from '../bitrix-core.service';
import { BITRIX_REQUEST_PROFILES } from '../bitrix-request-profile';
import { BITRIX_CALL_CLASS } from '../../context/bitrix-call-context';

/**
 * Какие ошибки Битрикса повторяем. Метод защищённый — зовём через
 * прототип с минимальным `this` (нужен только logger).
 */
const profile = BITRIX_REQUEST_PROFILES[BITRIX_CALL_CLASS.interactive];
const warn = jest.fn();
const pause = (
    error: unknown,
    retriesLeft = 1,
    attempt = 1,
    useProfile: typeof profile = profile,
): number | null =>
    (
        BitrixCore.prototype as unknown as {
            resolveRetryPause: (
                e: unknown,
                m: string,
                r: number,
                p: typeof profile,
                a: number,
            ) => number | null;
        }
    ).resolveRetryPause.call(
        { logger: { warn } },
        error,
        'crm.item.list',
        retriesLeft,
        useProfile,
        attempt,
    ) as number | null;

const http = (status: number) => ({ response: { status }, message: 'x' });

describe('BitrixCore — повтор запроса', () => {
    beforeEach(() => warn.mockClear());

    // garantservisvoronezh 09.11.2026 10:00:05: один 500 на crm.item.list
    // уронил окно холодного обзвона на 85 сделок — повторять обязаны.
    it.each([500, 502, 503, 504])(
        'HTTP %s — повтор с первой паузой для 5xx',
        status => {
            expect(pause(http(status))).toBe(profile.transientPausesMs?.[0]);
            expect(warn).toHaveBeenCalledTimes(1);
        },
    );

    it.each([400, 401, 403, 404])('HTTP %s — не повторяем', status => {
        expect(pause(http(status))).toBeNull();
    });

    it('попытки кончились — не повторяем даже 500', () => {
        expect(pause(http(500), 0)).toBeNull();
    });

    /*
     * gsv 21.12.2026: за сутки 25 запросов исчерпали попытки на 500, из них
     * 4 на ЗАПИСЬ (две сделки, компания и ещё одна сделка). Всплеск 500
     * держится минутами, поэтому у фона паузы растут, а попыток больше.
     */
    describe('всплеск 500 у фоновых вызовов', () => {
        const background =
            BITRIX_REQUEST_PROFILES[BITRIX_CALL_CLASS.background];

        it('паузы растут от попытки к попытке', () => {
            const pauses = background.transientPausesMs ?? [];
            expect(pauses.length).toBeGreaterThan(1);
            pauses.forEach((expected, index) => {
                expect(pause(http(500), 3, index + 1, background)).toBe(
                    expected,
                );
            });
        });

        it('паузы кончились — держим последнюю, а не возвращаемся к короткой', () => {
            const pauses = background.transientPausesMs ?? [];
            const last = pauses[pauses.length - 1];
            expect(pause(http(500), 3, pauses.length + 5, background)).toBe(
                last,
            );
        });

        it('попыток на 5xx больше, чем на прочие повторяемые сбои', () => {
            expect(background.transientRetries).toBeGreaterThan(
                background.retries + 1,
            );
        });

        it('суммарное ожидание перекрывает минуту всплеска', () => {
            const total = (background.transientPausesMs ?? []).reduce(
                (sum, ms) => sum + ms,
                0,
            );
            expect(total).toBeGreaterThanOrEqual(60_000);
        });

        it('прочие повторяемые сбои растущих пауз не получают', () => {
            const timeout = { code: 'ECONNABORTED', message: 'timeout of 1ms' };
            expect(pause(timeout, 3, 1, background)).toBe(
                background.timeoutPauseMs,
            );
            expect(pause(timeout, 3, 3, background)).toBe(
                background.timeoutPauseMs,
            );
        });
    });

    // gsirk 26.11.2026: Диск отказал в сохранении файла, повтор прошёл.
    it('400 с кодом DISK_FOLDER_22002 — временный отказ Диска, повтор с паузой «портал занят»', () => {
        const diskBusy = {
            message: 'Request failed with status code 400',
            response: {
                status: 400,
                data: {
                    error: 'DISK_FOLDER_22002',
                    error_description: 'Не удалось сохранить файл.',
                },
            },
        };

        expect(pause(diskBusy)).toBe(profile.busyPauseMs);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(pause(diskBusy, 0)).toBeNull();
    });

    it('другие 400 с телом ошибки Битрикса — не повторяем', () => {
        for (const error of [
            'ERROR_CORE',
            'DISK_FOLDER_22003',
            'BAD_REQUEST',
        ]) {
            expect(
                pause({
                    message: 'x',
                    response: { status: 400, data: { error } },
                }),
            ).toBeNull();
        }
    });

    // gsr 02.11.2026: сброшенный keep-alive сокет ронял пачку целиком.
    it('обрыв соединения («socket hang up», ECONNRESET) — короткая пауза и повтор', () => {
        expect(pause(new Error('socket hang up'))).toBe(
            profile.connectionResetPauseMs,
        );
        expect(
            pause(
                Object.assign(new Error('read ECONNRESET'), {
                    code: 'ECONNRESET',
                }),
            ),
        ).toBe(profile.connectionResetPauseMs);
    });

    it('прочая сетевая ошибка без HTTP-ответа — не повторяем', () => {
        expect(pause(new Error('getaddrinfo ENOTFOUND'))).toBeNull();
    });

    it('набор временных статусов — ровно серверные 5xx облака', () => {
        expect([...TRANSIENT_BITRIX_STATUSES].sort()).toEqual([
            500, 502, 503, 504,
        ]);
    });
});
