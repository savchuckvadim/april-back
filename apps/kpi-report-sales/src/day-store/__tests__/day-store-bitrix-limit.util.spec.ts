import {
    bitrixOperatingGuard,
    classifyBitrixFailure,
    DayStoreRetryLaterError,
} from '../lib/day-store-bitrix-limit.util';

const bitrixError = (code: string) =>
    Object.assign(new Error('Request failed with status code 400'), {
        response: { status: 400, data: { error: code, error_description: '' } },
    });

describe('отказы Битрикса для хранилища', () => {
    it('лимит времени метода — «повторить позже»; права, тариф, метод — «недоступно»; прочее — ошибка дня', () => {
        expect(classifyBitrixFailure(bitrixError('OPERATION_TIME_LIMIT'))).toBe(
            'retry-later',
        );
        expect(classifyBitrixFailure(new DayStoreRetryLaterError('x'))).toBe(
            'retry-later',
        );
        for (const code of [
            'ACCESS_DENIED',
            'FEATURE_NOT_AVAILABLE_ON_CURRENT_PLAN',
            'ERROR_METHOD_NOT_FOUND',
        ]) {
            expect(classifyBitrixFailure(bitrixError(code))).toBe(
                'unavailable',
            );
        }
        expect(
            classifyBitrixFailure(bitrixError('INTERNAL_SERVER_ERROR')),
        ).toBeNull();
        expect(classifyBitrixFailure(new Error('обрыв'))).toBeNull();
    });

    it('time.operating ниже порога — дальше без пауз', async () => {
        const pause = jest.fn(() => Promise.resolve());
        await bitrixOperatingGuard(
            'm',
            true,
            () => 0,
            pause,
        )({
            time: { operating: 120 },
        });
        expect(pause).not.toHaveBeenCalled();
    });

    it('выше порога: фоновая загрузка ждёт сброса окна (не дольше 10 минут), загрузка для отчёта — «повторить позже»', async () => {
        const now = 1_000_000_000_000;
        const pause = jest.fn(() => Promise.resolve());
        const body = {
            time: { operating: 350, operating_reset_at: now / 1000 + 120 },
        };
        await bitrixOperatingGuard('m', true, () => now, pause)(body);
        expect(pause).toHaveBeenCalledWith(121_000);
        await expect(
            bitrixOperatingGuard('m', false, () => now, pause)(body),
        ).rejects.toBeInstanceOf(DayStoreRetryLaterError);
        // Сброс окна дальше 10 минут — не ждём и фоновой загрузкой.
        await expect(
            bitrixOperatingGuard(
                'm',
                true,
                () => now,
                pause,
            )({
                time: { operating: 350, operating_reset_at: now / 1000 + 900 },
            }),
        ).rejects.toBeInstanceOf(DayStoreRetryLaterError);
    });
});
