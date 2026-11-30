import { Injectable, Logger } from '@nestjs/common';
import { AiService } from '../../ai/services/ai.service';
import { AiEntityDto } from '../../ai/dto/ai-entity.dto';
import {
    AGENT_ANALYSIS_TYPE,
    CALL_CLASSIFY_TYPE,
} from '../../ai/ai-record-types.const';
import { pickActiveAnalysis } from '../../ai/lib/ai-active-record.util';
import { TranscriptionStoreService } from '../../transcription/services/transcription.store.service';
import { asRecord, asString } from '../lib/json-value.util';
import { mapLiteAnalysis } from '../lib/analytics-lite.mapper';
import {
    earlyRecordOf,
    filterEarlyRecords,
    readLiteConversation,
} from '../lib/analytics-lite-conversation.mapper';
import { mapLiteStyle } from '../lib/analytics-lite-style.mapper';
import { logAnalyticsOutcome } from '../lib/analytics-outcome.logger';
import { filterAnalyticsRows } from '../lib/analytics-query-filter';
import { CallReportAnalyticsQueryDto } from '../dto/call-report-analytics-query.dto';
import {
    AnalyticsCallLiteRow,
    AnalyticsEarlyRecord,
    AnalyticsLiteConversation,
    AnalyticsLiteDataset,
} from '../types/analytics-lite.types';

/** Размер порции id для выборки ais (ограничение SQL IN). */
const AI_BATCH_SIZE = 500;

/**
 * Один звонок в «плоском» виде для агрегаторов отчётов:
 * строка транскрипции + распакованные результаты анализа/классификации.
 */
export interface AnalyticsCallRow {
    transcriptionId: string;
    callStartedAt: Date | null;
    durationSec: number | null;
    /** Bitrix-id менеджера (null — звонок обработан до сохранения менеджера). */
    managerId: string | null;
    /**
     * Итоговый тип звонка: из анализа агента (видел полный контекст),
     * иначе — из дешёвого классификатора; null — не определён.
     */
    callType: string | null;
    /** user_result глубокого анализа агента (null — агент ещё не разобрал). */
    analysis: Record<string, unknown> | null;
    /** user_result дешёвого классификатора (confidence, роль и т.п.). */
    classification: Record<string, unknown> | null;
}

/** Результат выборки: строки-кандидаты и статистика фильтрации для meta. */
export interface AnalyticsDataset {
    rows: AnalyticsCallRow[];
    totalCalls: number;
    skippedNoManager: number;
}

/** Поля строки, общие для полной и лёгкой выборок. */
type AnalyticsRowBase = Pick<
    AnalyticsCallRow,
    | 'transcriptionId'
    | 'callStartedAt'
    | 'durationSec'
    | 'managerId'
    | 'callType'
>;

/** Минимум транскрипции для базовых полей (есть и в полном, и в lite-view). */
interface TranscriptionSource {
    id: string;
    callStartedAt: Date | null;
    durationSec: string | null;
    userId: string | null;
}

/** Распакованные ais-записи одного звонка. */
interface CallAiRecords {
    records: AiEntityDto[];
    analysis: Record<string, unknown> | null;
    classification: Record<string, unknown> | null;
}

/** Звонок периода: записи `ais`, базовая строка и состав разговора (главная запись). */
interface CallUnit {
    ai: CallAiRecords;
    base: AnalyticsRowBase;
    conversation: AnalyticsLiteConversation | null;
}

/**
 * Выборка сырья для отчётов: transcriptions за период (по call_started_at)
 * + связанные ais-записи (агент/классификатор), затем фильтры запроса
 * (менеджер(ы), длительность, тип звонка). Только чтение, без
 * Bitrix-вызовов — отчёты строятся из накопленных данных.
 *
 * load — полные user_result для агрегаторов отчётов; loadLite — без
 * текста транскрипта и с проекцией разбора (AI-аналитика ОП).
 */
@Injectable()
export class CallReportAnalyticsDataService {
    private readonly logger = new Logger(CallReportAnalyticsDataService.name);

    constructor(
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly aiService: AiService,
    ) {}

    async load(query: CallReportAnalyticsQueryDto): Promise<AnalyticsDataset> {
        const started = Date.now();
        const transcriptions = await this.transcriptionStore.findDoneInPeriod(
            query.domain,
            new Date(query.from),
            new Date(query.to),
        );
        const { calls } = await this.partitionCalls(transcriptions);
        // Ранние записи разговоров — не звонки без разбора: в отчёты не идут.
        const candidates = calls.map(
            ({ ai, base }): AnalyticsCallRow => ({
                ...base,
                analysis: ai.analysis,
                classification: ai.classification,
            }),
        );
        const result = filterAnalyticsRows(candidates, query);
        logAnalyticsOutcome(
            this.logger,
            'Выборка отчёта',
            query,
            candidates.length,
            result,
            started,
        );
        return { ...result, totalCalls: candidates.length };
    }

    /**
     * Лёгкая выборка для AI-аналитики ОП (пульс / повестка / дайджест):
     * транскрипции БЕЗ текста (select нужных колонок) + только нужные поля
     * разбора (см. AnalyticsCallLiteRow). Фильтры — те же, что у load.
     *
     * Разговор из нескольких записей — один звонок: у главной записи
     * `durationSec` — весь разговор, `conversation` — состав. Ранние записи
     * в `rows` не попадают и в `totalCalls` не считаются, они отдельным
     * списком `earlyRecords` (фильтр по менеджерам запроса).
     */
    async loadLite(
        query: CallReportAnalyticsQueryDto,
    ): Promise<AnalyticsLiteDataset> {
        const started = Date.now();
        const transcriptions =
            await this.transcriptionStore.findDoneInPeriodLite(
                query.domain,
                new Date(query.from),
                new Date(query.to),
            );
        const { calls, early } = await this.partitionCalls(transcriptions);
        const candidates = calls.map(
            ({ ai, base, conversation }): AnalyticsCallLiteRow => ({
                ...base,
                ...mapLiteAnalysis(ai.analysis),
                // Маркеры стиля (S3): поля разбора, которые проекция
                // раньше теряла, — оси 1, 2, 6 и оффсет роли.
                style: mapLiteStyle(ai.analysis),
                ...(conversation ? { conversation } : {}),
            }),
        );
        const result = filterAnalyticsRows(candidates, query);
        logAnalyticsOutcome(
            this.logger,
            'Лёгкая выборка',
            query,
            candidates.length,
            result,
            started,
        );
        return {
            ...result,
            totalCalls: candidates.length,
            earlyRecords: filterEarlyRecords(early, query),
        };
    }

    /**
     * Строки периода → звонки и ранние записи разговоров. У главной записи
     * разговора длительность базовой строки — длительность всего разговора
     * (иначе порог минимальной длительности отсёк бы длинный разговор с
     * коротким последним звонком). Одиночный звонок — как раньше.
     */
    private async partitionCalls(
        transcriptions: readonly TranscriptionSource[],
    ): Promise<{ calls: CallUnit[]; early: AnalyticsEarlyRecord[] }> {
        const aiByTranscription = await this.loadAiRecords(
            transcriptions.map(row => row.id),
        );
        const calls: CallUnit[] = [];
        const early: AnalyticsEarlyRecord[] = [];
        for (const row of transcriptions) {
            const ai = this.unpackAi(aiByTranscription.get(row.id) ?? []);
            const base = this.baseRow(row, ai);
            const record = earlyRecordOf(
                base,
                ai.records,
                this.resolveClassifierType(ai),
            );
            if (record !== null) {
                early.push(record);
                continue;
            }
            const view = readLiteConversation(ai.analysis, base.durationSec);
            calls.push({
                ai,
                base: view ? { ...base, durationSec: view.durationSec } : base,
                conversation: view?.conversation ?? null,
            });
        }
        return { calls, early };
    }

    /** Идентификаторы, время, менеджер и итоговый тип звонка. */
    private baseRow(
        row: TranscriptionSource,
        ai: CallAiRecords,
    ): AnalyticsRowBase {
        return {
            transcriptionId: row.id,
            callStartedAt: row.callStartedAt,
            durationSec: row.durationSec ? Number(row.durationSec) : null,
            managerId: row.userId,
            callType: this.resolveCallType(ai),
        };
    }

    /**
     * Тип звонка: анализ агента (видел полный контекст) → user_result
     * классификатора → его result (код типа).
     */
    private resolveCallType(ai: CallAiRecords): string | null {
        return (
            asString(ai.analysis?.callType) ?? this.resolveClassifierType(ai)
        );
    }

    /** Тип звонка из классификатора: его user_result → его result (код типа). */
    private resolveClassifierType(ai: CallAiRecords): string | null {
        return (
            asString(ai.classification?.callType) ??
            ai.records.find(
                record => record.type === CALL_CLASSIFY_TYPE && record.result,
            )?.result ??
            null
        );
    }

    private unpackAi(records: AiEntityDto[]): CallAiRecords {
        return {
            records,
            analysis: this.pickUserResult(records, AGENT_ANALYSIS_TYPE),
            classification: this.pickUserResult(records, CALL_CLASSIFY_TYPE),
        };
    }

    /** ais-записи порциями (IN по transcription_id ограничен). */
    private async loadAiRecords(
        transcriptionIds: string[],
    ): Promise<Map<string, AiEntityDto[]>> {
        const byTranscription = new Map<string, AiEntityDto[]>();
        for (let i = 0; i < transcriptionIds.length; i += AI_BATCH_SIZE) {
            const batch = transcriptionIds.slice(i, i + AI_BATCH_SIZE);
            const records = await this.aiService.findByTranscriptionIds(batch);
            for (const record of records) {
                const key = String(record.transcription_id);
                const list = byTranscription.get(key) ?? [];
                list.push(record);
                byTranscription.set(key, list);
            }
        }
        return byTranscription;
    }

    /**
     * user_result АКТИВНОЙ записи типа (объект или null): после переразбора
     * старая запись помечена superseded, берётся новая с наибольшим id.
     */
    private pickUserResult(
        records: AiEntityDto[],
        type: string,
    ): Record<string, unknown> | null {
        return asRecord(pickActiveAnalysis(records, type)?.user_result);
    }
}
