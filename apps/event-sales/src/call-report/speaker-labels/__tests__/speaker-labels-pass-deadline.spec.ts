import { Logger } from '@nestjs/common';
import { runSpeakerLabelsPass } from '../speaker-labels.pass';
import { SpeakerLabelsService } from '../speaker-labels.service';
import {
    delayedGateway,
    DOMAIN,
    LABELS_ON,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Срок прохода по числу окон (часы подменены — без реального ожидания):
 * окна идут подряд, срок — 120 с на окно, общий на весь проход; в журнале —
 * число окон и данный проходу срок.
 */

/** 301 фраза — три окна: 0–149, 150–299 и 300. */
const THREE_WINDOWS = 301;

/** Проход, в котором модель отвечает на каждое окно через `delayMs`. */
function passWith(delayMs: number, lines: number) {
    const model = delayedGateway(delayMs);
    let settled = false;
    const pass = runSpeakerLabelsPass(model.gateway as never, {
        domain: DOMAIN,
        segments: unlabelledSegments(lines),
        ownOrgNames: [],
        model: undefined,
    }).finally(() => {
        settled = true;
    });

    return { model, pass, settled: () => settled };
}

describe('разметка говорящих: срок по числу окон', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('три окна по 50 с — укладывается (прежние 120 с на весь проход не пустили бы третье окно)', async () => {
        const { model, pass } = passWith(50_000, THREE_WINDOWS);

        await jest.advanceTimersByTimeAsync(150_000);
        const result = await pass;

        expect(result).toMatchObject({
            ok: true,
            requests: 3,
            windows: 3,
            limits: { maxRequests: 6, deadlineMs: 360_000 },
        });
        expect(model.calls).toHaveLength(3);
    });

    it('одно окно — прежние 120 с: ответ позже срока не ждём', async () => {
        const { pass, settled } = passWith(200_000, 4);

        await jest.advanceTimersByTimeAsync(119_999);
        expect(settled()).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        const result = await pass;

        expect(result).toMatchObject({
            ok: false,
            windows: 1,
            limits: { deadlineMs: 120_000 },
        });
        expect(result.ok ? '' : result.reason).toBe(
            'проход не уложился в 120 с',
        );
    });

    it('срок общий на все окна: три окна по 130 с — третье обрывается на 360 с', async () => {
        const { model, pass, settled } = passWith(130_000, THREE_WINDOWS);

        await jest.advanceTimersByTimeAsync(359_999);
        expect(settled()).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        const result = await pass;

        expect(result).toMatchObject({ ok: false, requests: 3, windows: 3 });
        expect(result.ok ? '' : result.reason).toBe(
            'проход не уложился в 360 с',
        );
        expect(model.calls).toHaveLength(3);
    });

    describe('журнал: окна и данный срок', () => {
        function prepareWith(delayMs: number) {
            const model = delayedGateway(delayMs);
            const store = { saveSegments: jest.fn().mockResolvedValue(true) };
            const service = new SpeakerLabelsService(
                model.gateway as never,
                store as never,
            );

            return service.prepareRow(
                rowWith(unlabelledSegments(THREE_WINDOWS)),
                DOMAIN,
                'persist',
                LABELS_ON,
            );
        }

        it('провал по сроку — в строке warn причина, число окон и срок', async () => {
            const warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation();
            const prepared = prepareWith(130_000);

            await jest.advanceTimersByTimeAsync(360_000);
            await prepared;

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'проход не уложился в 360 с; запросов 3 из 6, окон 3, срок 360 с',
                ),
            );
        });

        it('удача — в строке log число окон и срок', async () => {
            const log = jest
                .spyOn(Logger.prototype, 'log')
                .mockImplementation();
            const prepared = prepareWith(50_000);

            await jest.advanceTimersByTimeAsync(150_000);
            await prepared;

            expect(log).toHaveBeenCalledWith(
                expect.stringContaining('запросов 3 из 6, окон 3, срок 360 с'),
            );
        });
    });
});
