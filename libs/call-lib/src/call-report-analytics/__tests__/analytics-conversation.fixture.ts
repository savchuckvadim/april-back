/**
 * Фикстуры разговора из нескольких записей для тестов выборки отчётов:
 * строки транскрипций, записи `ais` (разбор, классификатор, пометка ранней
 * записи) и блок состава разговора.
 */
import {
    AGENT_ANALYSIS_TYPE,
    CALL_CLASSIFY_TYPE,
    CONVERSATION_RECORD_TYPE,
} from '../../ai/ai-record-types.const';
import { CallReportAnalyticsDataService } from '../services/call-report-analytics-data.service';
import type { ConversationRecordPlacement } from '../../call-report/conversation/conversation.types';
import type { CallReportAnalyticsQueryDto } from '../dto/call-report-analytics-query.dto';

export const CONVERSATION_QUERY: CallReportAnalyticsQueryDto = {
    domain: 'test.bitrix24.ru',
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-30T23:59:59.000Z',
};

/** Строка транскрипции, как её отдаёт лёгкая выборка store. */
export const transcriptionRow = (
    id: string,
    userId: string | null,
    durationSec: string | null,
    startedAt = '2026-11-10T10:00:00Z',
) => ({
    id,
    domain: CONVERSATION_QUERY.domain,
    callStartedAt: new Date(startedAt),
    durationSec,
    entityType: 'deal',
    entityId: '1',
    userId,
    createdAt: new Date('2026-11-10T10:30:00Z'),
});

export interface AiRecordPatch {
    id?: string;
    status?: string;
    result?: string;
}

let nextRecordId = 1000;

/** Запись `ais`: id по умолчанию растёт с каждой созданной записью (новее — больше). */
export const aiRecord = (
    transcriptionId: string,
    type: string,
    userResult: unknown,
    patch: AiRecordPatch = {},
) => ({
    id: patch.id ?? String(nextRecordId++),
    transcription_id: transcriptionId,
    type,
    status: patch.status ?? 'done',
    result: patch.result ?? '',
    user_result: userResult,
});

/** Место записи в блоке разговора. */
export const placement = (
    order: number,
    transcriptionId: number,
    durationSec: number,
    offsetSec = 0,
): ConversationRecordPlacement => ({
    order,
    transcriptionId,
    activityId: null,
    offsetSec,
    durationSec,
    gapSec: order === 1 ? null : 30,
});

/** Разбор главной записи с блоком разговора. */
export const mainAnalysis = (
    records: ConversationRecordPlacement[],
    extra: Record<string, unknown> = {},
) => ({
    callType: 'presentation',
    weightedScore: 64,
    conversation: { records },
    ...extra,
});

/** Пометка ранней записи. */
export const earlyMarker = (
    transcriptionId: string,
    mainTranscriptionId: number,
    order: number,
    patch: AiRecordPatch = {},
) =>
    aiRecord(
        transcriptionId,
        CONVERSATION_RECORD_TYPE,
        { mainTranscriptionId, order },
        patch,
    );

/** Классификатор: тип звонка в user_result. */
export const classifier = (transcriptionId: string, callType: string) =>
    aiRecord(transcriptionId, CALL_CLASSIFY_TYPE, { callType });

/** Разбор записи (agent-analysis). */
export const analysisRecord = (
    transcriptionId: string,
    userResult: unknown,
    patch: AiRecordPatch = {},
) => aiRecord(transcriptionId, AGENT_ANALYSIS_TYPE, userResult, patch);

/**
 * Разговор из двух записей: ранняя №1 (12 минут) и главная №2 (2 минуты) —
 * записи `ais` и строки транскрипций для менеджера 7.
 */
export const twoRecordConversation = () => ({
    lite: [
        transcriptionRow('1', '7', '720', '2026-11-10T10:00:00Z'),
        transcriptionRow('2', '7', '120', '2026-11-10T10:13:00Z'),
    ],
    ai: [
        classifier('1', 'presentation'),
        earlyMarker('1', 2, 1),
        analysisRecord(
            '2',
            mainAnalysis([placement(1, 1, 720), placement(2, 2, 120, 750)]),
        ),
    ],
});

/** Сервис выборки с замоканными хранилищами транскрипций и записей `ais`. */
export const makeDataService = (options: {
    lite?: unknown[];
    ai?: unknown[];
}) =>
    new CallReportAnalyticsDataService(
        {
            findDoneInPeriod: jest.fn().mockResolvedValue(options.lite ?? []),
            findDoneInPeriodLite: jest
                .fn()
                .mockResolvedValue(options.lite ?? []),
        } as never,
        {
            findByTranscriptionIds: jest
                .fn()
                .mockResolvedValue(options.ai ?? []),
        } as never,
    );
