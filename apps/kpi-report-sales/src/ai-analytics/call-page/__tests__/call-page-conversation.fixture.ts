/**
 * Общие данные тестов разговора из нескольких записей: две записи одного
 * звонка (связь оборвалась, менеджер перезвонил) и их записи `ais`.
 *
 * Запись 1 (№ 41, ранняя): 09:41:00, 100 с. Запись 2 (№ 42, главная):
 * 09:44:00, 60 с, пауза между ними 80 с. На общей оси вторая запись
 * начинается со 100-й секунды, весь разговор — 160 с.
 */
import { NotFoundException } from '@nestjs/common';
import {
    AiEntityDto,
    type AiService,
    type ConversationRecordPlacement,
    type TranscriptionPipelineView,
    type TranscriptionStoreService,
    type TranscriptSegment,
} from '@lib/call-lib';
import type { CallPageCall } from '../call-page-call.resolver';
import { CallPageConversationService } from '../call-page-conversation.service';

export const DOMAIN = 'portal.bitrix24.ru';
export const EARLY_ID = '41';
export const MAIN_ID = '42';

export const segmentOf = (
    startSec: number,
    endSec: number,
    speaker: TranscriptSegment['speaker'],
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker, text });

export const EARLY_SEGMENTS: TranscriptSegment[] = [
    segmentOf(0, 6, 'manager', 'Добрый день, это Ирина, компания Гарант.'),
    segmentOf(7, 14, 'client', 'Нет, спасибо, это дорого для нас.'),
    segmentOf(90, 99, 'manager', 'Алло, вы меня слышите, связь пропала.'),
];

export const MAIN_SEGMENTS: TranscriptSegment[] = [
    segmentOf(
        0,
        8,
        'manager',
        'Продолжим, я говорила про скидку десять процентов.',
    ),
    segmentOf(
        9,
        20,
        'client',
        'Хорошо, пришлите коммерческое предложение на почту.',
    ),
];

export const rowOf = (
    fields: Partial<TranscriptionPipelineView> = {},
): TranscriptionPipelineView => ({
    id: MAIN_ID,
    dedupKey: null,
    domain: DOMAIN,
    activityId: '702',
    callId: null,
    callStartedAt: new Date('2026-11-12T09:44:00.000Z'),
    provider: 'yandex',
    status: 'done',
    text: 'Продолжим. Хорошо.',
    segments: MAIN_SEGMENTS,
    durationSec: '60',
    entityType: 'deal',
    entityId: '9041',
    userId: '15',
    createdAt: null,
    updatedAt: null,
    ...fields,
});

export const earlyRow = (
    fields: Partial<TranscriptionPipelineView> = {},
): TranscriptionPipelineView =>
    rowOf({
        id: EARLY_ID,
        activityId: '701',
        callStartedAt: new Date('2026-11-12T09:41:00.000Z'),
        text: 'Добрый день. Нет, спасибо.',
        segments: EARLY_SEGMENTS,
        durationSec: '100',
        ...fields,
    });

/** Состав разговора, как его хранит разбор главной записи. */
export const PLACEMENTS: ConversationRecordPlacement[] = [
    {
        order: 1,
        transcriptionId: 41,
        activityId: '701',
        offsetSec: 0,
        durationSec: 100,
        gapSec: null,
    },
    {
        order: 2,
        transcriptionId: 42,
        activityId: '702',
        offsetSec: 100,
        durationSec: 60,
        gapSec: 80,
    },
];

export const aiRecord = (fields: Partial<AiEntityDto>): AiEntityDto =>
    fields as AiEntityDto;

/** Разбор главной записи; `extra` дополняет нагрузку, `block` — состав разговора. */
export function mainAnalysis(
    extra: Record<string, unknown> = {},
    block: readonly ConversationRecordPlacement[] | null = PLACEMENTS,
): AiEntityDto {
    return aiRecord({
        id: '900',
        type: 'agent-analysis',
        status: 'done',
        transcription_id: MAIN_ID,
        report_item_id: '512',
        user_result: {
            summary: 'Разговор из двух записей.',
            score: 6,
            ...(block === null ? {} : { conversation: { records: block } }),
            ...extra,
        },
    });
}

/** Пометка ранней записи: разбор разговора лежит у главной. */
export const markerOf = (order = 1, mainId = Number(MAIN_ID)): AiEntityDto =>
    aiRecord({
        id: '30',
        type: 'conversation-record',
        status: 'done',
        transcription_id: EARLY_ID,
        user_result: { mainTranscriptionId: mainId, order },
    });

/** Одиночный разбор ранней записи, замещённый разбором разговора. */
export const supersededAnalysis = (): AiEntityDto =>
    aiRecord({
        id: '20',
        type: 'agent-analysis',
        status: 'superseded',
        transcription_id: EARLY_ID,
        user_result: { summary: 'Старый разбор одной записи.' },
    });

/** Звонок, на который ведёт ссылка на раннюю запись. */
export const earlyCall = (
    records: AiEntityDto[] = [markerOf(), supersededAnalysis()],
    row: TranscriptionPipelineView = earlyRow(),
): CallPageCall => ({ row, domain: DOMAIN, records });

/** Звонок, на который ведёт ссылка на главную запись. */
export const mainCallOf = (
    records: AiEntityDto[] = [mainAnalysis()],
    row: TranscriptionPipelineView = rowOf(),
): CallPageCall => ({ row, domain: DOMAIN, records });

export interface ConversationHarnessOptions {
    /** Строки расшифровок по номеру; чего нет — «не найдено». */
    rows?: Record<string, TranscriptionPipelineView>;
    /** Записи `ais` по номеру расшифровки. */
    ais?: Record<string, AiEntityDto[]>;
}

/** Сервис разговора на подставных хранилищах. */
export function conversationHarness(options: ConversationHarnessOptions = {}) {
    const rows = options.rows ?? {
        [EARLY_ID]: earlyRow(),
        [MAIN_ID]: rowOf(),
    };
    const aiById = options.ais ?? { [MAIN_ID]: [mainAnalysis()] };
    const findPipelineById = jest.fn((id: string) =>
        id in rows
            ? Promise.resolve(rows[id])
            : Promise.reject(new NotFoundException('Transcription not found')),
    );
    const findByTranscriptionIds = jest.fn((ids: string[]) =>
        Promise.resolve(ids.flatMap(id => aiById[id] ?? [])),
    );
    const service = new CallPageConversationService(
        { findPipelineById } as unknown as TranscriptionStoreService,
        { findByTranscriptionIds } as unknown as AiService,
    );

    return { service, findPipelineById, findByTranscriptionIds };
}
