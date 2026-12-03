import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    TranscriptionStoreService,
    stitchConversation,
    withoutSpeakerLabels,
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
import { ConversationAssembler } from './conversation-assembler';
import { ConversationCheckCache } from './conversation-check.cache';
import { resolveKnownConversation } from './conversation-known';
import { ConversationRowReader } from './conversation-row-reader';
import { isUsableRow } from './conversation-rows.util';
import {
    readConversationSettings,
    type ConversationSettings,
} from './conversation-settings.util';
import { preparedRecordsOf } from '../speaker-labels/speaker-labels-conversation.util';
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
 * resolve — первичный разбор: соседние записи того же менеджера по той же
 * сущности CRM (и, если перезвон из другой карточки включён, других
 * сущностей при короткой паузе) проверяются моделью и склеиваются —
 * ConversationAssembler. resolveKnown — то же по уже подтверждённому составу.
 * restore — повторные разборы (догон, переразбор, предпросмотр): состав
 * разговора уже сохранён, модель не нужна.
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
    private readonly reader: ConversationRowReader;
    /** Первичный разбор: записи без подписей говорящих, как до разметки. */
    private readonly routeReader: ConversationRowReader;
    private readonly assembler: ConversationAssembler;

    constructor(
        transcriptions: TranscriptionStoreService,
        llm: StructuredLlmGateway,
        configService: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
        @Optional() redis?: RedisService,
    ) {
        this.settings =
            settings ?? envOnlyReader(key => configService.get<string>(key));
        this.reader = new ConversationRowReader(transcriptions);
        this.routeReader = new ConversationRowReader(
            transcriptions,
            withoutSpeakerLabels,
        );
        this.assembler = new ConversationAssembler({
            transcriptions,
            reader: this.routeReader,
            gateway: llm,
            cache: new ConversationCheckCache(redis),
            logger: this.logger,
        });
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
     * выключен, у записи нет менеджера, сущности CRM или времени, соседей нет
     * или модель не подтвердила продолжение, любой сбой (разбор пойдёт по
     * одной записи, как раньше).
     */
    async resolve(
        domain: string,
        transcriptionId: number,
    ): Promise<ConversationResolution | null> {
        try {
            const settings = await this.readSettings();
            if (settings.mode === 'off') return null;

            return await this.assembler.assemble(
                domain,
                transcriptionId,
                settings,
            );
        } catch (error) {
            this.logger.warn(
                `Разговор из нескольких записей (${domain}), запись ${transcriptionId}: сборка не удалась, разбор пойдёт по одной записи: ${(error as Error).message}`,
            );

            return null;
        }
    }

    /**
     * Теневые проверки (режим `shadow`), запущенные до вызова, завершились.
     * resolve их не ждёт; ждать нужно только тестам.
     */
    shadowsSettled(): Promise<void> {
        return this.assembler.shadowsSettled();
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
        { prepareRow }: ConversationRestoreOptions = {},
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
        const records = await preparedRecordsOf(usable, row, prepareRow);

        return conversationSourceOf(
            stitchConversation(records.map(recordSourceOf)),
        );
    }
}
