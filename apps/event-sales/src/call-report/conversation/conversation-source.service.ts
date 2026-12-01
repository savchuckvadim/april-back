import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    TranscriptionStoreService,
    stitchConversation,
    type ConversationBlock,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { RedisService } from '@lib/core/redis/redis.service';
import { StructuredLlmGateway } from '@lib/llm-gateway';
import {
    VENDOR_SETTINGS_READER,
    envOnlyReader,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import {
    buildConversationChain,
    type ConversationCandidate,
    type ConversationChainOptions,
} from './conversation-chain.util';
import { ConversationCheckCache } from './conversation-check.cache';
import { ConversationCheckRun } from './conversation-check-run';
import { resolveKnownConversation } from './conversation-known';
import { ConversationRowReader } from './conversation-row-reader';
import { CONVERSATION_MAX_RECORDS } from './conversation.const';
import { formatConversationLog } from './conversation-log.util';
import {
    conversationKeyOf,
    isUsableRow,
    overlongChainLength,
    searchRangeOf,
    toChainCandidates,
    usableRowsAround,
    type UsableRowsAround,
} from './conversation-rows.util';
import { CONVERSATION_MIN_RECORDS } from './conversation-service.const';
import {
    readConversationSettings,
    type ConversationSettings,
} from './conversation-settings.util';
import { withoutSpeakerLabels } from '../speaker-labels/speaker-labels-row.util';
import type {
    AnalysisSource,
    ConversationResolution,
    ConversationRestoreOptions,
} from './conversation-source.types';
import {
    conversationSourceOf,
    recordSourceOf,
    singleSourceOf,
} from './conversation-source.util';

/**
 * Источник разбора звонка (этап «склейка записей»): по записи отвечает «это
 * одиночная запись» или «это разговор из таких-то записей, вот склеенная
 * расшифровка». Если связь оборвалась и менеджер перезвонил, в базе две
 * записи одного разговора: разбирать их надо вместе.
 *
 * resolve — первичный разбор: ищет соседние записи того же менеджера по той
 * же сделке, цепочку по времени проверяет моделью и склеивает. resolveKnown —
 * то же по уже подтверждённому составу. restore — повторные разборы (догон,
 * переразбор, предпросмотр): состав разговора уже сохранён, модель не нужна.
 *
 * Состояния на звонок здесь нет: всё, что копится за разговор (ответы,
 * счётчики), живёт в ConversationCheckRun, который создаётся на каждый вызов
 * resolve. Bitrix сервису не нужен.
 *
 * К первичному разбору звонка сервис подключён через
 * ConversationAnalysisService, к повторным — через restoreConversation.
 */
@Injectable()
export class ConversationSourceService {
    private readonly logger = new Logger(ConversationSourceService.name);
    private readonly settings: VendorSettingsReader;
    private readonly cache: ConversationCheckCache;
    private readonly reader: ConversationRowReader;
    /** Первичный разбор: записи без подписей говорящих, как до разметки. */
    private readonly routeReader: ConversationRowReader;

    constructor(
        private readonly transcriptions: TranscriptionStoreService,
        private readonly llm: StructuredLlmGateway,
        configService: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
        @Optional() redis?: RedisService,
    ) {
        this.settings =
            settings ?? envOnlyReader(key => configService.get<string>(key));
        this.cache = new ConversationCheckCache(redis);
        this.reader = new ConversationRowReader(transcriptions);
        this.routeReader = new ConversationRowReader(
            transcriptions,
            withoutSpeakerLabels,
        );
    }

    /**
     * Включена ли склейка записей: те же настройки, что читает `resolve`.
     * Нужна вызывающему, чтобы при выключенном режиме не делать ничего
     * лишнего (ни обращений к базе, ни проверок). Сбой чтения настроек —
     * значения по умолчанию (режим выключен).
     */
    async isEnabled(): Promise<boolean> {
        return (await this.readSettings()).mode !== 'off';
    }

    /** Настройки склейки одним обращением; сбой чтения — значения по умолчанию. */
    private readSettings(): Promise<ConversationSettings> {
        return readConversationSettings(this.settings, this.logger);
    }

    /**
     * Первичный разбор: запись `transcriptionId` — одиночная (`null`) или
     * одна из записей разговора. `null` — склейка не применяется: режим
     * выключен, у записи нет менеджера, сделки или времени, соседей нет или
     * модель не подтвердила продолжение, любой сбой (разбор пойдёт по одной
     * записи, как раньше).
     */
    async resolve(
        domain: string,
        transcriptionId: number,
    ): Promise<ConversationResolution | null> {
        try {
            const settings = await this.readSettings();
            if (settings.mode === 'off') return null;

            return await this.assemble(domain, transcriptionId, settings);
        } catch (error) {
            this.logger.warn(
                `Разговор из нескольких записей (${domain}), запись ${transcriptionId}: сборка не удалась, разбор пойдёт по одной записи: ${(error as Error).message}`,
            );

            return null;
        }
    }

    /**
     * Главная запись по подтверждённому составу (его положила в задание
     * ранняя запись): записи `recordIds` читаются и склеиваются, модель не
     * зовётся. Что-то не так — `null`: вызывающий идёт обычным `resolve`.
     */
    resolveKnown(
        domain: string,
        recordIds: readonly number[],
    ): Promise<ConversationResolution | null> {
        return resolveKnownConversation(
            this.routeReader,
            this.logger,
            domain,
            recordIds,
        );
    }

    /**
     * Повторный разбор: источник по составу, сохранённому в разборе главной
     * записи. `block === null` — одиночная запись. Модель не нужна и режим не
     * читается: состав разговора уже зафиксирован. Запись блока не нашлась,
     * пуста или это не запись главной строки — предупреждение и одиночный
     * источник. Сбой хранилища пробрасывается: вызывающий решает, повторить
     * ли задание. `prepareRow` — подписи говорящих у прочих записей, уже
     * проверенных на пригодность (строку `row` готовит сам вызывающий).
     */
    async restore(
        row: TranscriptionPipelineView,
        block: ConversationBlock | null,
        options: ConversationRestoreOptions = {},
    ): Promise<AnalysisSource> {
        if (block === null) return singleSourceOf(row);
        const ids = [...block.records]
            .sort((left, right) => left.order - right.order)
            .map(record => record.transcriptionId);
        if (!ids.includes(Number(row.id))) {
            this.logger.warn(
                `Разговор из нескольких записей: записи ${row.id} нет в сохранённом составе (${ids.join(', ')}) — разбор по одной записи`,
            );

            return singleSourceOf(row);
        }
        const rows = await this.reader.readMany(ids, row);
        const usable = rows.filter(isUsableRow);
        if (usable.length < rows.length) {
            this.logger.warn(
                `Разговор из нескольких записей: некоторые записи состава ${ids.join(', ')} не найдены или пусты — запись ${row.id} разбирается по одной записи`,
            );

            return singleSourceOf(row);
        }
        const { prepareRow } = options;
        const records = prepareRow
            ? await Promise.all(
                  usable.map(item => (item === row ? item : prepareRow(item))),
              )
            : usable;

        return conversationSourceOf(
            stitchConversation(records.map(recordSourceOf)),
        );
    }

    /** Якорь → соседи по времени → полные строки цепочки → проверка и склейка. */
    private async assemble(
        domain: string,
        anchorId: number,
        settings: ConversationSettings,
    ): Promise<ConversationResolution | null> {
        const anchor = await this.routeReader.read(anchorId);
        const key = anchor === null ? null : conversationKeyOf(anchor);
        const range =
            anchor === null ? null : searchRangeOf(anchor.callStartedAt);
        if (anchor === null || key === null || range === null) return null;

        const candidates = toChainCandidates(
            await this.transcriptions.findConversationCandidates(
                domain,
                key,
                range.from,
                range.to,
            ),
        );
        const options = {
            windowSec: settings.windowSec,
            maxRecords: CONVERSATION_MAX_RECORDS,
        };
        const chain = buildConversationChain(anchorId, candidates, options);
        if (chain.length < CONVERSATION_MIN_RECORDS) {
            this.noteOverlongChain(domain, anchorId, candidates, options);

            return null;
        }
        const rows = await this.routeReader.readMany(
            chain.map(candidate => candidate.transcriptionId),
            anchor,
        );
        const anchorIndex = chain.findIndex(
            candidate => candidate.transcriptionId === anchorId,
        );
        const around = usableRowsAround(rows, anchorIndex);

        return around === null
            ? null
            : this.confirmAndStitch(domain, anchorId, around);
    }

    /**
     * Соседние записи проверяются моделью, подтверждённые склеиваются. Меньше
     * двух подтверждённых записей — `null`.
     */
    private async confirmAndStitch(
        domain: string,
        anchorId: number,
        around: UsableRowsAround,
    ): Promise<ConversationResolution | null> {
        const run = new ConversationCheckRun(
            this.llm,
            this.cache,
            this.logger,
            domain,
        );
        const { from, to } = await run.confirmAround(
            around.rows,
            around.anchorIndex,
        );
        const rows = around.rows.slice(from, to + 1);
        if (rows.length < CONVERSATION_MIN_RECORDS) return null;

        const stitched = stitchConversation(rows.map(recordSourceOf));
        const { records } = stitched;
        this.logger.log(
            formatConversationLog({
                domain,
                transcriptionIds: records.map(record => record.transcriptionId),
                gapsSec: records.slice(1).map(record => record.gapSec),
                requests: run.requestsSent,
                cacheHits: run.cacheHits,
            }),
        );
        const mainId = records[records.length - 1].transcriptionId;

        return {
            rows,
            mainId,
            anchorIsMain: mainId === anchorId,
            source: conversationSourceOf(stitched),
            completions: run.completions,
        };
    }

    /** Рядом с якорем больше записей, чем бывает в разговоре, — строка в журнал. */
    private noteOverlongChain(
        domain: string,
        anchorId: number,
        candidates: readonly ConversationCandidate[],
        options: ConversationChainOptions,
    ): void {
        const length = overlongChainLength(anchorId, candidates, options);
        if (length === null) return;
        this.logger.log(
            `Разговор из нескольких записей (${domain}): рядом с записью ${anchorId} ${length} записей подряд, больше ${options.maxRecords} — это не разговор, запись разбирается отдельно`,
        );
    }
}
