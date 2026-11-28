import {
    AGENT_ANALYSIS_TYPE,
    AI_RECORD_SUPERSEDED_STATUS,
    CALL_RESUME_TYPE,
    CONVERSATION_RECORD_TYPE,
} from '@lib/call-lib';
import type { HistoryAiRecord } from '../services/call-context-history-result.util';
import type { HistoryRow } from '../services/call-context-history.util';

/** Фикстуры истории паспорта: записи ais и прошлые расшифровки. */

let nextId = 1;

/** Следующий id записи: по возрастанию, как у настоящих записей. */
const newId = (): string => String(nextId++);

/** Сброс счётчика id — в beforeEach теста. */
export const resetRecordIds = (): void => {
    nextId = 1;
};

/** Разбор звонка (agent-analysis); status = 'superseded' — замещённый. */
export const analysisRecord = (
    transcriptionId: string,
    userResult: unknown,
    status?: string,
): HistoryAiRecord => ({
    id: newId(),
    transcription_id: transcriptionId,
    type: AGENT_ANALYSIS_TYPE,
    status,
    user_result: userResult,
});

/** Замещённый разбор звонка. */
export const supersededAnalysis = (
    transcriptionId: string,
    userResult: unknown,
): HistoryAiRecord =>
    analysisRecord(transcriptionId, userResult, AI_RECORD_SUPERSEDED_STATUS);

/** Резюме отдельного шага call-resume. */
export const resumeRecord = (
    transcriptionId: string,
    result: string,
): HistoryAiRecord => ({
    id: newId(),
    transcription_id: transcriptionId,
    type: CALL_RESUME_TYPE,
    result,
});

/** Пометка ранней записи разговора из нескольких записей. */
export const markerRecord = (
    transcriptionId: string,
    userResult: unknown = { mainTranscriptionId: 500, order: 1 },
    status?: string,
): HistoryAiRecord => ({
    id: newId(),
    transcription_id: transcriptionId,
    type: CONVERSATION_RECORD_TYPE,
    status,
    user_result: userResult,
});

/** Прошлая расшифровка из хранилища. */
export const previousRow = (id: string, startedAt?: string): HistoryRow => ({
    id,
    callStartedAt: startedAt ? new Date(startedAt) : null,
});

/** Разбор в форме, как его пишет глубокий анализ (нужные истории поля). */
export const fullAnalysis = (overrides: Record<string, unknown> = {}) => ({
    summary: 'Клиент просил прислать КП на трёх сотрудников.',
    outcome: 'callback_dated',
    nextStep: {
        set: true,
        description: 'Созвониться и обсудить КП',
        date: '2026-08-12',
    },
    score: 7,
    ...overrides,
});
