import type {
    TranscriptSegment,
    TranscriptSpeaker,
    TranscriptionPipelineView,
} from '@lib/call-lib';
import type {
    ModelCall,
    ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';

/**
 * Сегменты, строки и ответы модели для тестов разметки говорящих: настоящих
 * запросов нет. Шлюз модели — fakeGateway из conversation-model.fixture.
 */

export const DOMAIN = 'test.bitrix24.ru';

/** Аргумент `arg` вызова `call` подставной функции. */
export const callArg = (mock: jest.Mock, arg: number, call = 0): unknown =>
    (mock.mock.calls[call] as unknown[])[arg];

/** Все аргументы вызова `call` подставной функции. */
export const callArgsOf = (mock: jest.Mock, call = 0): unknown[] =>
    mock.mock.calls[call] as unknown[];

/** `count` сегментов без подписей: «Реплика N», по 5 секунд. */
export function unlabelledSegments(count: number): TranscriptSegment[] {
    return Array.from({ length: count }, (_, index) => ({
        startSec: index * 5,
        endSec: index * 5 + 4,
        speaker: 'unknown' as const,
        text: `Реплика ${index}`,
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
        text: 'Реплика 0 Реплика 1',
        segments,
        durationSec: '60',
        entityType: 'deal',
        entityId: '9001',
        userId: '17',
        createdAt: null,
        updatedAt: null,
        ...over,
    };
}

/** Размечаемые строки запроса: блок «РАЗМЕТЬ СТРОКИ a–b» (включительно). */
export function windowOf(call: ModelCall): [number, number] {
    const match = /РАЗМЕТЬ СТРОКИ (\d+)–(\d+)/.exec(call.user);

    return [Number(match?.[1]), Number(match?.[2])];
}

/** Подпись строки в ответах подставной модели: чётные — менеджер, нечётные — клиент. */
export const expectedLabel = (index: number): TranscriptSpeaker =>
    index % 2 === 0 ? 'manager' : 'client';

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
