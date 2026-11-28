import { Logger } from '@nestjs/common';
import {
    stitchConversation,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import { ConversationAnalysisService } from '../conversation-analysis.service';
import type { ConversationResolution } from '../conversation-source.types';
import {
    conversationSourceOf,
    recordSourceOf,
} from '../conversation-source.util';
import { DOMAIN, makeRow, at } from './conversation-source.fixture';

/**
 * Подставки для тестов подключения склейки записей к первичному разбору:
 * записи разговора, результат сборки разговора, хранилище `ais` в памяти,
 * очередь, приём, переписыватель карточки и сборка ConversationAnalysisService.
 * Настоящих запросов к базе, очереди, модели и Битриксу нет.
 */

/** Запись `ais` в памяти (поля, которые читает код). */
export type FakeAiRow = Record<string, unknown> & { id: string };

/** Реплики записи: одна фраза менеджера в начале (секунды 0–20 от начала записи). */
export const timedSegments = (text: string): TranscriptSegment[] => [
    { startSec: 0, endSec: 20, speaker: 'manager', text },
    { startSec: 25, endSec: 50, speaker: 'client', text: 'Слушаю вас' },
];

/** Записи разговора подряд: номера 1..count, у каждой номер активности (число), сегменты и 60 секунд. */
export function conversationRows(count: number): TranscriptionPipelineView[] {
    return Array.from({ length: count }, (_, index) => {
        const id = index + 1;

        return makeRow(id, {
            activityId: String(500 + id),
            callId: `call-${id}`,
            callStartedAt: at(index * 120),
            durationSec: '60',
            segments: timedSegments(`Запись №${id} говорит.`),
        });
    });
}

/** Ответ модели проверки «это продолжение?» с расходом токенов. */
export function completion(tokens = 100): StructuredLlmResponse {
    return {
        result: { isContinuation: true },
        usage: {
            promptTokens: tokens - 10,
            completionTokens: 10,
            totalTokens: tokens,
        },
        model: 'test-model',
        provider: 'vibecode',
    };
}

/** Результат сборки разговора: записи, склейка, якорь (по умолчанию — последняя запись). */
export function makeResolution(
    rows: TranscriptionPipelineView[],
    options: { anchorId?: number; completions?: StructuredLlmResponse[] } = {},
): ConversationResolution {
    const mainId = Number(rows[rows.length - 1].id);

    return {
        rows,
        mainId,
        anchorIsMain: (options.anchorId ?? mainId) === mainId,
        source: conversationSourceOf(
            stitchConversation(rows.map(recordSourceOf)),
        ),
        completions: options.completions ?? [],
    };
}

/** Данные задания ANALYZE ранней (или любой) записи. */
export function analyzePayload(
    transcriptionId: string,
    over: Record<string, unknown> = {},
) {
    return {
        domain: DOMAIN,
        activityId: 500 + Number(transcriptionId),
        dealId: 9001,
        durationSec: 60,
        createSmartItem: true,
        transcriptionId,
        ...over,
    };
}

/** Хранилище `ais` в памяти: поиск по транскрипциям, создание и обновление. */
export function fakeAis(initial: FakeAiRow[] = []) {
    const rows: FakeAiRow[] = initial.map(row => ({ ...row }));
    let nextId = 900;
    const findByTranscriptionIds = jest.fn((ids: string[]) =>
        Promise.resolve(
            rows
                .filter(row => ids.includes(String(row.transcription_id)))
                .map(row => ({ ...row })),
        ),
    );
    const create = jest.fn((dto: Record<string, unknown>) => {
        const row: FakeAiRow = { ...dto, id: String(nextId++) };
        rows.push(row);

        return Promise.resolve({ ...row });
    });
    const update = jest.fn((id: string, dto: Record<string, unknown>) => {
        const row = rows.find(item => item.id === id);
        if (row === undefined) return Promise.reject(new Error('нет записи'));
        Object.assign(row, dto);

        return Promise.resolve({ ...row });
    });

    return { ai: { findByTranscriptionIds, create, update }, rows };
}

/** Подставки сервиса: источник, очередь, приём, переписыватель, цена. */
export function makeAnalysisService(
    options: {
        enabled?: boolean;
        resolution?: ConversationResolution | null;
        /** Что отвечает чтение по подтверждённому составу (resolveKnown); по умолчанию — null. */
        known?: ConversationResolution | null;
        records?: FakeAiRow[];
        rewriteOutcome?: unknown;
    } = {},
) {
    const store = fakeAis(options.records);
    const source = {
        isEnabled: jest.fn().mockResolvedValue(options.enabled ?? true),
        resolve: jest.fn().mockResolvedValue(options.resolution ?? null),
        resolveKnown: jest.fn().mockResolvedValue(options.known ?? null),
    };
    // След в Битриксе у ранних записей: подставка, настоящий Битрикс не нужен.
    const earlyCards = {
        noteEarlyRecords: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { dispatch: jest.fn().mockResolvedValue({}) };
    const intake = {
        intake: jest.fn().mockResolvedValue({
            aiId: '7',
            smartItemId: 500,
            smartInstalled: true,
        }),
    };
    const rewrite = {
        rewrite: jest
            .fn()
            .mockResolvedValue(
                options.rewriteOutcome ?? { kind: 'written', itemId: 500 },
            ),
    };
    const llmPrice = {
        resolvePricing: jest
            .fn()
            .mockResolvedValue({ perThousand: 2, byProvider: {} }),
    };
    const service = new ConversationAnalysisService(
        source as never,
        store.ai as never,
        queue as never,
        intake as never,
        rewrite as never,
        llmPrice as never,
        earlyCards as never,
    );

    return {
        service,
        source,
        queue,
        intake,
        rewrite,
        llmPrice,
        earlyCards,
        ...store,
    };
}

/** Аргументы вызова подставной функции (jest хранит их как any). */
export const callArgs = (mock: jest.Mock, index = 0): unknown[] =>
    mock.mock.calls[index] as unknown[];

/** Журнал сервиса: вывод в консоль подавлен, записи видны тесту. */
export function spyOnAnalysisLog() {
    return {
        warn: jest.spyOn(Logger.prototype, 'warn').mockImplementation(),
        log: jest.spyOn(Logger.prototype, 'log').mockImplementation(),
        error: jest.spyOn(Logger.prototype, 'error').mockImplementation(),
    };
}
