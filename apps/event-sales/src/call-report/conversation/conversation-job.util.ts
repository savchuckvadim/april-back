import {
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    parseTranscriptionDurationSec,
    type CallReportEntityType,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { CallReportAnalyzeStagePayload } from '../use-cases/call-report-pipeline.use-case';
import {
    CONVERSATION_JOB_ID_PREFIX,
    CONVERSATION_JOB_ID_STAGE,
    CONVERSATION_JOB_ID_WORD,
} from './conversation-analysis.const';
import { CONVERSATION_MIN_RECORDS } from './conversation-service.const';

/**
 * Задание на разбор главной записи разговора (его ставит ранняя запись):
 * номер задания и данные задания, собранные из строки главной записи.
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Целое неотрицательное число из строки таблицы; иначе null. */
function idOf(raw: string | null): number | null {
    if (raw === null || !/^\d+$/.test(raw.trim())) return null;

    return Number(raw.trim());
}

/**
 * Тип владельца звонка из строки таблицы: сделка, лид, а у звонка без сделки
 * — компания или контакт (их нельзя превращать в «сделку по умолчанию»:
 * номер компании ушёл бы в задание как номер сделки). Чужое значение — null.
 */
function entityTypeOf(raw: string | null): CallReportEntityType | null {
    return raw === CALL_REPORT_ENTITY_TYPE_DEAL ||
        raw === CALL_REPORT_ENTITY_TYPE_LEAD ||
        raw === CALL_REPORT_ENTITY_TYPE_COMPANY ||
        raw === CALL_REPORT_ENTITY_TYPE_CONTACT
        ? raw
        : null;
}

/**
 * Номер задания:
 * `call-report:<домен>:analyze:conversation-<главная>-<записи через _>`.
 * В номере весь состав, а не только число записей: очередь отбрасывает
 * задание с уже стоящим номером, и это должно значить «такой же разговор уже
 * в очереди» — тогда пометка ранней записи верна. Состав из того же числа
 * записей, но других, — другой номер, задание не потеряется.
 */
export function conversationJobId(
    domain: string,
    mainTranscriptionId: number | string,
    recordIds: readonly (number | string)[],
): string {
    return [
        CONVERSATION_JOB_ID_PREFIX,
        domain,
        CONVERSATION_JOB_ID_STAGE,
        `${CONVERSATION_JOB_ID_WORD}-${mainTranscriptionId}-${recordIds.join('_')}`,
    ].join(':');
}

/**
 * Данные задания ANALYZE для главной записи. Адрес звонка, сущность, время
 * и длительность берутся из строки главной записи (их туда записала стадия
 * распознавания), флаги задания (`createSmartItem`, `ignoreDurationGate`,
 * «без карточки» и «без алертов» догона прошлого) и домен — из задания
 * ранней записи. `recordIds` — подтверждённый состав
 * разговора (номера записей по порядку): главная запись разбирается по нему
 * без повторной проверки моделью; не задан — поля в задании нет. Нет номера
 * активности или сущности главной записи (старая строка) — собрать задание
 * нельзя, null.
 */
export function mainAnalyzePayload(
    payload: CallReportAnalyzeStagePayload,
    main: TranscriptionPipelineView,
    recordIds?: readonly string[],
): CallReportAnalyzeStagePayload | null {
    const activityId = idOf(main.activityId);
    const dealId = idOf(main.entityId);
    if (activityId === null || dealId === null) return null;

    return {
        domain: payload.domain,
        activityId,
        dealId,
        entityType: entityTypeOf(main.entityType) ?? undefined,
        callId: main.callId ?? undefined,
        callStartedAtIso: main.callStartedAt?.toISOString(),
        durationSec:
            parseTranscriptionDurationSec(main.durationSec) ?? undefined,
        callerUserId: idOf(main.userId) ?? undefined,
        createSmartItem: payload.createSmartItem,
        ignoreDurationGate: payload.ignoreDurationGate,
        ...(payload.skipCard ? { skipCard: true } : {}),
        ...(payload.skipAlerts ? { skipAlerts: true } : {}),
        transcriptionId: main.id,
        ...(recordIds === undefined
            ? {}
            : { conversationRecordIds: [...recordIds] }),
    };
}

/**
 * Подтверждённый состав разговора из задания: номера записей по порядку.
 * Состав годится, если в нём не меньше двух записей, все номера — целые
 * числа и последняя запись — та, что разбирается (`transcriptionId`).
 * Иначе — null: главная запись собирается обычным путём.
 */
export function knownRecordIdsOf(
    payload: CallReportAnalyzeStagePayload,
    transcriptionId: string,
): number[] | null {
    const ids = payload.conversationRecordIds;
    if (
        !Array.isArray(ids) ||
        ids.length < CONVERSATION_MIN_RECORDS ||
        ids[ids.length - 1] !== transcriptionId
    ) {
        return null;
    }
    const numbers = ids.map(id => idOf(typeof id === 'string' ? id : null));

    return numbers.every((id): id is number => id !== null) ? numbers : null;
}
