import type { TranscriptSegment } from '@lib/call-lib';
import {
    fakeGateway,
    permanentError,
    transientError,
    type ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';
import { SPEAKER_LABEL_UNIT_MAX_CHARS } from '../speaker-labels.const';
import {
    DEFAULT_SPEAKER_LABELS_BUDGET,
    type SpeakerLabelsBudget,
} from '../speaker-labels-limits.util';
import { runSpeakerLabelsPass } from '../speaker-labels.pass';
import {
    alternatingLabels,
    DOMAIN,
    expectedLabel,
    partialLabels,
    phraseText,
    unlabelledSegments,
    windowOf,
    wordSegments,
} from './speaker-labels.fixture';

/**
 * Проход «кто говорит»: фразы, окна по очереди с подписанным хвостом
 * предыдущего окна, доля ответов, повтор, запас запросов, срок и остановка
 * на первом неразмеченном окне.
 */

const input = (segments: TranscriptSegment[]) => ({
    domain: DOMAIN,
    segments,
    ownOrgNames: [],
    model: 'bitrix/deep',
});

const run = (
    handler: ModelHandler,
    segments: TranscriptSegment[],
    budget?: Partial<SpeakerLabelsBudget>,
) => {
    const model = fakeGateway(handler);
    const result = runSpeakerLabelsPass(
        model.gateway as never,
        input(segments),
        { ...DEFAULT_SPEAKER_LABELS_BUDGET, ...budget },
    );

    return { model, result };
};

describe('runSpeakerLabelsPass', () => {
    it('короткий звонок — один запрос, подпись на каждый сегмент', async () => {
        const { model, result } = run(alternatingLabels, unlabelledSegments(4));

        const pass = await result;

        expect(pass).toMatchObject({
            ok: true,
            labels: ['manager', 'client', 'manager', 'client'],
            requests: 1,
            // Одно окно — прежние пределы: 120 с и повтор.
            windows: 1,
            limits: { maxRequests: 2, deadlineMs: 120_000 },
        });
        expect(pass.completions).toHaveLength(1);
        expect(model.calls[0].options).toEqual({
            model: 'bitrix/deep',
            deferExhaustedAlert: true,
        });
    });

    describe('доля ответов (S1)', () => {
        it('ответ покрыл меньше 90 % строк — повтор; второй полный — разметка', async () => {
            const { model, result } = run(
                (call, index) =>
                    index === 1
                        ? partialLabels(0.4)(call, index)
                        : alternatingLabels(call, index),
                unlabelledSegments(10),
            );

            const pass = await result;

            expect(pass.ok).toBe(true);
            expect(model.calls).toHaveLength(2);
            // Расход — у обоих ответов, отвергнутый тоже стоил токенов.
            expect(pass.completions).toHaveLength(2);
        });

        it('обе попытки неполные — проход не удался', async () => {
            const { model, result } = run(
                partialLabels(0.5),
                unlabelledSegments(10),
            );

            const pass = await result;

            expect(pass).toMatchObject({ ok: false, requests: 2 });
            expect(pass.ok ? '' : pass.reason).toContain(
                'ответ покрыл 5 из 10 строк',
            );
            expect(model.calls).toHaveLength(2);
        });

        it('пустой массив подписей — неудача, а не «всё unknown»', async () => {
            const pass = await run(
                () => ({ labels: [] }),
                unlabelledSegments(3),
            ).result;

            expect(pass.ok).toBe(false);
        });

        it('ровно 90 % — разметка; явный unknown считается ответом, неотвеченные — unknown', async () => {
            const pass = await run(partialLabels(0.9), unlabelledSegments(150))
                .result;

            expect(pass.ok).toBe(true);
            if (!pass.ok) return;
            expect(pass.labels.slice(0, 2)).toEqual(['manager', 'client']);
            expect(pass.labels.slice(135)).toEqual(
                Array.from({ length: 15 }, () => 'unknown'),
            );

            const allUnknown = await run(call => {
                const [from, to] = windowOf(call);
                return {
                    labels: Array.from(
                        { length: to - from + 1 },
                        (_, offset) => ({ i: from + offset, s: 'unknown' }),
                    ),
                };
            }, unlabelledSegments(3)).result;
            expect(allUnknown.ok).toBe(true);
        });
    });

    describe('фразы (S2a) и длинные куски (S2e)', () => {
        it('пословная расшифровка: строка модели — фраза, подпись фразы — всем её сегментам', async () => {
            const { model, result } = run(
                alternatingLabels,
                wordSegments(8, 4),
            );

            const pass = await result;

            expect(model.calls).toHaveLength(1);
            expect(model.calls[0].user).toContain(
                'РАЗМЕТЬ СТРОКИ 0–1:\n0 | [00:00] | слово0 слово1 слово2 слово3.\n1 | [00:02] | слово4 слово5 слово6 слово7.',
            );
            expect(pass).toMatchObject({
                ok: true,
                labels: [
                    'manager',
                    'manager',
                    'manager',
                    'manager',
                    'client',
                    'client',
                    'client',
                    'client',
                ],
            });
        });

        it('кусок длиннее предела модели не отдаётся и остаётся unknown', async () => {
            const long = 'а'.repeat(SPEAKER_LABEL_UNIT_MAX_CHARS + 1);
            const segments: TranscriptSegment[] = [
                ...unlabelledSegments(1),
                { startSec: 10, endSec: 600, speaker: 'unknown', text: long },
                {
                    startSec: 601,
                    endSec: 604,
                    speaker: 'unknown',
                    text: phraseText(2),
                },
            ];
            const { model, result } = run(alternatingLabels, segments);

            const pass = await result;

            expect(model.calls[0].user).not.toContain(long.slice(0, 50));
            expect(model.calls[0].user).toContain('РАЗМЕТЬ СТРОКИ 0–1:');
            expect(pass).toMatchObject({
                ok: true,
                labels: ['manager', 'unknown', 'client'],
            });
        });
    });

    describe('окна по очереди (S3) и пределы (S2b–d)', () => {
        it('второе окно видит хвост первого уже с подписями, контекст после — без подписей', async () => {
            const { model, result } = run(
                alternatingLabels,
                unlabelledSegments(151),
            );

            const pass = await result;

            expect(pass.ok).toBe(true);
            expect(model.calls).toHaveLength(2);
            expect(model.calls[0].user).toContain(
                'КОНТЕКСТ ПОСЛЕ (не размечай):\n150 | [12:30] | Фраза 150',
            );
            expect(model.calls[1].user).toContain(
                `КОНТЕКСТ ДО (уже размечено):\n145 | [12:05] | ${expectedLabel(145)} | Фраза 145`,
            );
            expect(model.calls[1].user).toContain(
                `149 | [12:25] | ${expectedLabel(149)} | Фраза 149`,
            );
            expect(model.calls[1].user).toContain('РАЗМЕТЬ СТРОКИ 150–150:');
            // Неверные подписи строк контекста из ответов не взяты.
            if (pass.ok) {
                expect(pass.labels).toEqual(
                    Array.from({ length: 151 }, (_, index) =>
                        expectedLabel(index),
                    ),
                );
            }
        });

        it('после первого неразмеченного окна следующие не запрашиваются', async () => {
            const { model, result } = run(
                (call, index) =>
                    windowOf(call)[0] === 150
                        ? { labels: [] }
                        : alternatingLabels(call, index),
                unlabelledSegments(301),
            );

            const pass = await result;

            expect(pass.ok).toBe(false);
            // Окно 1 — один запрос, окно 2 — две попытки, окно 3 — ни одной.
            expect(model.calls).toHaveLength(3);
            expect(
                model.calls.some(call =>
                    call.user.includes('РАЗМЕТЬ СТРОКИ 300'),
                ),
            ).toBe(false);
        });

        it('окон больше предела — проход не начинается, срока и запаса нет', async () => {
            const { model, result } = run(
                alternatingLabels,
                unlabelledSegments(301),
                { maxWindows: 2 },
            );

            const pass = await result;

            expect(pass).toMatchObject({
                ok: false,
                requests: 0,
                windows: 3,
                limits: { maxRequests: 0, deadlineMs: 0 },
            });
            expect(pass.ok ? '' : pass.reason).toContain('окон 3, предел 2');
            expect(model.calls).toHaveLength(0);
        });

        it('запас запросов кончился на повторах — проход не удался', async () => {
            // Два окна без запаса повторов: предел — 2 запроса.
            const { model, result } = run(
                (call, index) =>
                    index === 2
                        ? partialLabels(0.1)(call, index)
                        : alternatingLabels(call, index),
                unlabelledSegments(151),
                { retryReserve: 0 },
            );

            const pass = await result;

            expect(pass.ok).toBe(false);
            expect(pass.ok ? '' : pass.reason).toContain('больше предела 2');
            expect(model.calls).toHaveLength(2);
        });

        it('срок прохода вышел — неудача, ответа не ждём', async () => {
            const gateway = {
                structuredCompletionWithUsage: jest.fn(
                    () => new Promise<never>(() => undefined),
                ),
            };

            const pass = await runSpeakerLabelsPass(
                gateway as never,
                input(unlabelledSegments(3)),
                { ...DEFAULT_SPEAKER_LABELS_BUDGET, windowDeadlineMs: 30 },
            );

            expect(pass.ok).toBe(false);
            expect(pass.ok ? '' : pass.reason).toContain('не уложился');
        });

        it('временный сбой поставщика — повтор; постоянный — сразу неудача', async () => {
            const transient = run((call, index) => {
                if (index === 1) throw transientError();
                return alternatingLabels(call, index);
            }, unlabelledSegments(2));
            const permanent = run(() => {
                throw permanentError();
            }, unlabelledSegments(2));

            expect((await transient.result).ok).toBe(true);
            expect(transient.model.calls).toHaveLength(2);
            expect((await permanent.result).ok).toBe(false);
            expect(permanent.model.calls).toHaveLength(1);
        });
    });
});
