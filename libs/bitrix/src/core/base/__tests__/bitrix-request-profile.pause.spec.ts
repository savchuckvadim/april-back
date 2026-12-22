import {
    AWAITED_COOLDOWN_OPERATING_SEC,
    HEAVY_BACKGROUND_PROCESSING_SEC,
    MAX_BACKGROUND_COOLDOWN_MS,
    backgroundCooldownMs,
    backgroundPauseMs,
} from '../bitrix-request-profile';

describe('backgroundPauseMs — пауза после тяжёлого фонового ответа', () => {
    const heavy = HEAVY_BACKGROUND_PROCESSING_SEC + 3;

    it('обычный фон: ровно как backgroundCooldownMs, operating не важен', () => {
        for (const processingSec of [null, 0.5, 2, 2.5, heavy, 60]) {
            for (const operatingSec of [null, 0, 100, 500]) {
                expect(
                    backgroundPauseMs({
                        processingSec,
                        operatingSec,
                        awaitedByPerson: false,
                    }),
                ).toBe(backgroundCooldownMs(processingSec));
            }
        }
        expect(
            backgroundPauseMs({
                processingSec: 60,
                operatingSec: null,
                awaitedByPerson: false,
            }),
        ).toBe(MAX_BACKGROUND_COOLDOWN_MS);
    });

    it('ждёт человек, operating ниже порога или неизвестен: без паузы', () => {
        for (const operatingSec of [
            null,
            133,
            AWAITED_COOLDOWN_OPERATING_SEC - 1,
        ]) {
            expect(
                backgroundPauseMs({
                    processingSec: heavy,
                    operatingSec,
                    awaitedByPerson: true,
                }),
            ).toBe(0);
        }
    });

    it('ждёт человек, operating на пороге и выше: пауза как у фона', () => {
        for (const operatingSec of [AWAITED_COOLDOWN_OPERATING_SEC, 300]) {
            expect(
                backgroundPauseMs({
                    processingSec: heavy,
                    operatingSec,
                    awaitedByPerson: true,
                }),
            ).toBe(backgroundCooldownMs(heavy));
        }
    });

    it('ждёт человек у предела, но запрос лёгкий: паузы нет', () => {
        expect(
            backgroundPauseMs({
                processingSec: 1,
                operatingSec: 400,
                awaitedByPerson: true,
            }),
        ).toBe(0);
    });
});
