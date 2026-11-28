/**
 * Разговор из нескольких записей в лёгкой выборке: чтение пометки ранней
 * записи и блока главной записи из `ais`, сборка полей строки и набора.
 * Чистые функции: без DI, Prisma и Bitrix; форма JSON в `user_result` может
 * быть любой — всё нечитаемое даёт «обычный звонок».
 *
 * Слова: запись разговора (record), главная запись (последняя, у неё разбор
 * всего разговора), ранняя запись (помечена записью CONVERSATION_RECORD_TYPE).
 */
import { CONVERSATION_RECORD_TYPE } from '../../ai/ai-record-types.const';
import {
    pickActiveAnalysis,
    type AiActiveRecordView,
} from '../../ai/lib/ai-active-record.util';
import {
    readConversationBlock,
    readConversationRecordResult,
} from '../../call-report/conversation/conversation-record.util';
import type {
    ConversationBlock,
    ConversationRecordResult,
} from '../../call-report/conversation/conversation.types';
import type { CallReportAnalyticsQueryDto } from '../dto/call-report-analytics-query.dto';
import type {
    AnalyticsEarlyRecord,
    AnalyticsLiteConversation,
} from '../types/analytics-lite.types';
import { allowedManagers } from './analytics-query-filter';

/** Запись `ais` для чтения пометки: поля выбора активной и `user_result`. */
export type ConversationMarkerSource = AiActiveRecordView & {
    user_result?: unknown;
};

/** Базовые поля строки, нужные ранней записи. */
export interface EarlyRecordBase {
    transcriptionId: string;
    managerId: string | null;
    callStartedAt: Date | null;
    durationSec: number | null;
}

/** Главная запись разговора: поле строки и длительность ВСЕГО разговора. */
export interface LiteConversationView {
    conversation: AnalyticsLiteConversation;
    durationSec: number;
}

/**
 * Пометка ранней записи: действующая запись CONVERSATION_RECORD_TYPE,
 * читаемая как `ConversationRecordResult`. Замещённые пометки не в счёт;
 * нет пометки или она нечитаема — null (обычный звонок).
 */
export function readEarlyMark(
    records: readonly ConversationMarkerSource[],
): ConversationRecordResult | null {
    const marker = pickActiveAnalysis(records, CONVERSATION_RECORD_TYPE);
    return marker ? readConversationRecordResult(marker.user_result) : null;
}

/**
 * Длительность всего разговора — сумма длительностей записей блока
 * (отрицательные считаются нулём). Суммы нет — null.
 */
export function conversationTotalDurationSec(
    block: ConversationBlock,
): number | null {
    const total = block.records.reduce(
        (sum, record) => sum + Math.max(0, record.durationSec),
        0,
    );
    return total > 0 ? total : null;
}

/**
 * Разговор главной записи из `user_result` её действующего разбора: блок
 * `conversation.records` с двумя и более записями и положительной суммой
 * длительностей. Иначе null — строка остаётся строкой обычного звонка.
 * `ownDurationSec` — длительность самой главной записи (её строки).
 */
export function readLiteConversation(
    analysis: Record<string, unknown> | null,
    ownDurationSec: number | null,
): LiteConversationView | null {
    const block = readConversationBlock(analysis);
    if (block === null) return null;
    const durationSec = conversationTotalDurationSec(block);
    if (durationSec === null) return null;
    return {
        conversation: { records: block.records.length, ownDurationSec },
        durationSec,
    };
}

/**
 * Ранняя запись по пометке: пометка действующая, читается и ведёт на ДРУГУЮ
 * запись (пометка на саму себя — порча данных: запись остаётся звонком,
 * иначе звонок пропал бы из выборки). Пометка главнее одиночного разбора:
 * у ранней записи он мог остаться действующим. Тип звонка — только из
 * классификатора (`classifierType`), разбор одиночной записи не читается.
 */
export function earlyRecordOf(
    base: EarlyRecordBase,
    records: readonly ConversationMarkerSource[],
    classifierType: string | null,
): AnalyticsEarlyRecord | null {
    const mark = readEarlyMark(records);
    if (mark === null) return null;
    const mainTranscriptionId = String(mark.mainTranscriptionId);
    if (mainTranscriptionId === base.transcriptionId) return null;
    return {
        transcriptionId: base.transcriptionId,
        managerId: base.managerId,
        callStartedAt: base.callStartedAt,
        durationSec: base.durationSec,
        callType: classifierType,
        mainTranscriptionId,
        order: mark.order,
    };
}

/**
 * Ранние записи под фильтр по менеджерам запроса — тем же способом, что у
 * строк (`allowedManagers`). Фильтры типа и длительности к ним не
 * применяются, число «без менеджера» они не увеличивают.
 */
export function filterEarlyRecords(
    records: readonly AnalyticsEarlyRecord[],
    query: CallReportAnalyticsQueryDto,
): AnalyticsEarlyRecord[] {
    const allowed = allowedManagers(query);
    if (allowed === null) return [...records];
    return records.filter(
        record => record.managerId !== null && allowed.has(record.managerId),
    );
}
