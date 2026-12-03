import { Logger } from '@nestjs/common';
import {
    CALL_SPEAKER_LABELS_HINT_RULES,
    type SpeakerLabelsHint,
} from '../../contracts/call-speaker-labels-hint.contract';
import { CALL_SPEAKER_LABELS_PROMPT } from '../../contracts/call-speaker-labels.contract';
import { fakeGateway } from '../../conversation/__tests__/conversation-model.fixture';
import { SPEAKER_LABELS_HINT_DEADLINE_MS } from '../speaker-labels.const';
import { speakerLabelsHintWithin } from '../speaker-labels-hint-deadline';
import { runSpeakerLabelsPass } from '../speaker-labels.pass';
import {
    alternatingLabels,
    DOMAIN,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Срок подсказки «кто в разговоре»: имя ждём не дольше
 * SPEAKER_LABELS_HINT_DEADLINE_MS. Не успело — разметка идёт без подсказки,
 * одна строка warn; поздний ответ или отказ поставщика проход не трогает.
 */

type HintOf = () => Promise<SpeakerLabelsHint | null>;

const NAME = 'Яна Петрова';

/** Поставщик, который никогда не отвечает; `fail` — отказ «когда-нибудь потом». */
function hangingHint() {
    let fail: (error: unknown) => void = () => undefined;
    const hintOf = jest.fn(
        () =>
            new Promise<SpeakerLabelsHint | null>((_resolve, reject) => {
                fail = reject;
            }),
    );

    return { hintOf, fail: (error: unknown) => fail(error) };
}

describe('подсказка разметки: свой срок', () => {
    let warn: jest.SpyInstance;
    const warnText = (call: number): string =>
        String((warn.mock.calls[call] as unknown[])[0]);

    beforeEach(() => {
        jest.useFakeTimers();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const passWith = (
        hintOf: HintOf,
        model = fakeGateway(alternatingLabels),
    ) => ({
        model,
        pass: runSpeakerLabelsPass(model.gateway as never, {
            domain: DOMAIN,
            segments: unlabelledSegments(4),
            ownOrgNames: [],
            model: undefined,
            hintOf,
        }),
    });

    it('срок — 8 секунд', () => {
        expect(SPEAKER_LABELS_HINT_DEADLINE_MS).toBe(8_000);
    });

    it('поставщик не отвечает — через 8 с разметка идёт без подсказки, одна строка warn', async () => {
        const { hintOf } = hangingHint();
        const { model, pass } = passWith(hintOf);
        let settled = false;
        void pass.then(() => {
            settled = true;
        });

        await jest.advanceTimersByTimeAsync(
            SPEAKER_LABELS_HINT_DEADLINE_MS - 1,
        );
        expect(settled).toBe(false);
        expect(model.calls).toHaveLength(0);

        await jest.advanceTimersByTimeAsync(1);
        const result = await pass;

        expect(result.ok).toBe(true);
        expect(hintOf).toHaveBeenCalledTimes(1);
        expect(model.calls).toHaveLength(1);
        expect(model.calls[0].system).toBe(CALL_SPEAKER_LABELS_PROMPT);
        expect(model.calls[0].user).not.toContain('КТО В РАЗГОВОРЕ');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warnText(0)).toContain('имя менеджера не получено за 8 с');
        expect(warnText(0)).toContain('разметка без подсказки');
    });

    it('поздний отказ поставщика после срока: итог прохода тот же, второй строки warn нет', async () => {
        const { hintOf, fail } = hangingHint();
        const { pass } = passWith(hintOf);

        await jest.advanceTimersByTimeAsync(SPEAKER_LABELS_HINT_DEADLINE_MS);
        await expect(pass).resolves.toMatchObject({ ok: true });

        jest.useRealTimers();
        fail(new Error('портал ответил поздно'));
        // Дать отказу дойти до подписчиков (.catch и Promise.race).
        await new Promise(resolve => setImmediate(resolve));

        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('имя пришло до срока — подсказка в задании и во входе, warn нет', async () => {
        const hintOf = jest.fn(
            () =>
                new Promise<SpeakerLabelsHint>(resolve =>
                    setTimeout(
                        () => resolve({ managerName: NAME }),
                        SPEAKER_LABELS_HINT_DEADLINE_MS - 100,
                    ),
                ),
        );
        const { model, pass } = passWith(hintOf);

        await jest.advanceTimersByTimeAsync(
            SPEAKER_LABELS_HINT_DEADLINE_MS - 100,
        );
        const result = await pass;

        expect(result.ok).toBe(true);
        expect(model.calls[0].system).toBe(
            `${CALL_SPEAKER_LABELS_PROMPT}\n\n${CALL_SPEAKER_LABELS_HINT_RULES}`,
        );
        expect(model.calls[0].user).toContain(`- менеджер: «${NAME}»`);
        expect(warn).not.toHaveBeenCalled();
    });

    it.each<[string, HintOf]>([
        ['отказ', () => Promise.reject(new Error('сбой'))],
        // Отказ значением null (не Error) — как бывает у сторонних библиотек.
        ['отказ не ошибкой', () => Promise.reject(null as unknown as Error)],
        [
            'исключение до обещания',
            () => {
                throw new Error('сбой');
            },
        ],
    ])(
        'поставщик упал (%s) — null без строки warn: причину пишет он сам',
        async (_title, hintOf) => {
            await expect(
                speakerLabelsHintWithin(hintOf, DOMAIN),
            ).resolves.toBeNull();
            expect(warn).not.toHaveBeenCalled();
            expect(jest.getTimerCount()).toBe(0);
        },
    );
});
