import type {
    TranscriptSegment,
    TranscriptSpeaker,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    fakeGateway,
    type ModelCall,
    type ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';
import type { SpeakerLabelsSettings } from '../speaker-labels-row.util';

/**
 * Сегменты, строки и ответы модели для тестов разметки говорящих: настоящих
 * запросов нет. Шлюз модели — fakeGateway из conversation-model.fixture.
 */

export const DOMAIN = 'test.bitrix24.ru';

/** Момент чтения строки (updated_at) — по нему сохранение проверяет, что строку не переписали. */
export const READ_AT = new Date('2026-12-01T10:00:00.000Z');

/** Настройки портала, уже прочитанные вызывающим: разметка включена. */
export const LABELS_ON: SpeakerLabelsSettings = {
    speakerLabelsEnabled: true,
    ownOrgNames: [],
    deepAnalysisModel: null,
};

/** Настройки портала, уже прочитанные вызывающим: разметка выключена. */
export const LABELS_OFF: SpeakerLabelsSettings = {
    ...LABELS_ON,
    speakerLabelsEnabled: false,
};

/** Аргумент `arg` вызова `call` подставной функции. */
export const callArg = (mock: jest.Mock, arg: number, call = 0): unknown =>
    (mock.mock.calls[call] as unknown[])[arg];

/** Все аргументы вызова `call` подставной функции. */
export const callArgsOf = (mock: jest.Mock, call = 0): unknown[] =>
    mock.mock.calls[call] as unknown[];

/** Текст фразового сегмента: пять слов — расшифровка не пословная. */
export const phraseText = (index: number): string =>
    `Фраза ${index} без подписи говорящего`;

/**
 * `count` фразовых сегментов без подписей (по 5 секунд, паузы по 2 секунды):
 * склейки во фразы нет — одна строка для модели на сегмент.
 */
export function unlabelledSegments(count: number): TranscriptSegment[] {
    return Array.from({ length: count }, (_, index) => ({
        startSec: index * 5,
        endSec: index * 5 + 3,
        speaker: 'unknown' as const,
        text: phraseText(index),
    }));
}

/**
 * Пословная расшифровка: `count` сегментов по слову подряд, без пауз;
 * каждое `sentenceEvery`-е слово кончает предложение (точка).
 */
export function wordSegments(
    count: number,
    sentenceEvery = 4,
): TranscriptSegment[] {
    return Array.from({ length: count }, (_, index) => ({
        startSec: index * 0.5,
        endSec: index * 0.5 + 0.25,
        speaker: 'unknown' as const,
        text: `слово${index}${(index + 1) % sentenceEvery === 0 ? '.' : ''}`,
    }));
}

/** Сегменты с подписями «менеджер, клиент, менеджер…» (сохранённая разметка). */
export function labelledSegments(count: number): TranscriptSegment[] {
    return unlabelledSegments(count).map((segment, index) => ({
        ...segment,
        speaker: expectedLabel(index),
    }));
}

/** Строка расшифровки с сегментами. */
export function rowWith(
    segments: TranscriptSegment[] | null,
    over: Partial<TranscriptionPipelineView> = {},
): TranscriptionPipelineView {
    return {
        id: '42',
        dedupKey: `${DOMAIN}:700`,
        domain: DOMAIN,
        activityId: '700',
        callId: null,
        callStartedAt: null,
        provider: 'yandex',
        status: 'done',
        text: 'Текст расшифровки без меток',
        segments,
        durationSec: '60',
        entityType: 'deal',
        entityId: '9001',
        userId: '17',
        createdAt: null,
        updatedAt: READ_AT,
        ...over,
    };
}

/** Размечаемые строки запроса: блок «РАЗМЕТЬ СТРОКИ a–b» (включительно). */
export function windowOf(call: ModelCall): [number, number] {
    const match = /РАЗМЕТЬ СТРОКИ (\d+)–(\d+)/.exec(call.user);

    return [Number(match?.[1]), Number(match?.[2])];
}

/** Подпись строки в ответах подставной модели: чётные — менеджер, нечётные — клиент. */
export function expectedLabel(index: number): TranscriptSpeaker {
    return index % 2 === 0 ? 'manager' : 'client';
}

/** Подпись «наоборот» — такой у строки быть не должно. */
const oppositeLabel = (index: number): TranscriptSpeaker =>
    expectedLabel(index) === 'manager' ? 'client' : 'manager';

/**
 * Ответ модели по окну: подписи всех размечаемых строк, плюс неверные
 * подписи у соседних строк контекста — брать их нельзя.
 */
export const alternatingLabels: ModelHandler = call => {
    const [from, to] = windowOf(call);
    const labels: { i: number; s: TranscriptSpeaker }[] = [];
    for (let index = from; index <= to; index++) {
        labels.push({ i: index, s: expectedLabel(index) });
    }
    labels.push(
        { i: from - 1, s: oppositeLabel(from - 1) },
        { i: to + 1, s: oppositeLabel(to + 1) },
    );

    return { labels };
};

/**
 * Подставной шлюз, который отвечает через `delayMs` — для подменённых часов
 * (jest.useFakeTimers); ответ — как у fakeGateway с тем же `handler`.
 */
export function delayedGateway(
    delayMs: number,
    handler: ModelHandler = alternatingLabels,
) {
    const model = fakeGateway(handler);
    const answer = model.gateway.structuredCompletionWithUsage;
    const structuredCompletionWithUsage = (
        ...args: Parameters<typeof answer>
    ): Promise<unknown> =>
        answer(...args).then(
            response =>
                new Promise(resolve =>
                    setTimeout(() => resolve(response), delayMs),
                ),
        );

    return { ...model, gateway: { structuredCompletionWithUsage } };
}

/** Ответ модели только на первые `share` строк окна (доля 0..1). */
export const partialLabels =
    (share: number): ModelHandler =>
    call => {
        const [from, to] = windowOf(call);
        const answered = Math.floor((to - from + 1) * share);
        return {
            labels: Array.from({ length: answered }, (_, offset) => ({
                i: from + offset,
                s: expectedLabel(from + offset),
            })),
        };
    };
