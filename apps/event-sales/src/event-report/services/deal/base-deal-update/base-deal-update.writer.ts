import { Logger } from '@nestjs/common';
import { toTimelineCommentDirect } from '@lib/bitrix/consts/timeline.consts';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { REPORT_BATCH_STRICT } from '../../../lib/event-report-batch';
import { batchCommandErrors } from '../../../lib/event-report-batch-rollback';
import { BaseDealUpdate } from './base-deal-update.types';
import { mergeBaseDealUpdates } from './base-deal-update.merge';
import {
    BaseDealSurveyOverflow,
    BaseDealUpdateVariant,
    BaseDealUpdateVariantLabel,
    buildBaseDealUpdateVariants,
    describeDealFieldSizes,
} from './base-deal-update.variants';

/** Ключ команды обновления основной сделки (его же знает досылка отчёта). */
export const BASE_DEAL_UPDATE_CMD_PREFIX = 'update_base_deal_';

export const BASE_DEAL_UPDATE_STATUS = {
    /** Обновлять нечего: сделку создаёт основная пачка либо сделок нет. */
    skipped: 'skipped',
    written: 'written',
    /** Записан урезанный вариант (см. BASE_DEAL_UPDATE_VARIANT). */
    degraded: 'degraded',
    failed: 'failed',
} as const;

export type BaseDealUpdateStatus =
    (typeof BASE_DEAL_UPDATE_STATUS)[keyof typeof BASE_DEAL_UPDATE_STATUS];

export interface BaseDealUpdateOutcome {
    status: BaseDealUpdateStatus;
    variant: BaseDealUpdateVariantLabel | null;
    /** Ключи полей, не записанных урезанным вариантом. */
    dropped: readonly string[];
    error: string | null;
}

/**
 * Отказ, который может означать переполнение строки сделки: ошибка базы
 * («SQL query error», «Row size too large») либо безликий «Internal server
 * error», которым Битрикс с октября 2026 отвечает на тот же лимит у смартов.
 * Урезанные варианты лишь ужимают поля: если дело не в размере, последний
 * вариант упадёт так же, и итог будет «не обновлена» с тревогой.
 */
export const DEAL_ROW_LIMIT_ERROR_TEXT =
    /SQL query error|Row size too large|internal server error/i;

/** Практический размер одного комментария ленты (навык bitrix-field-limits). */
const TIMELINE_PART_CHARS = 8000;

const SURVEY_TIMELINE_HEADER =
    'Ответы анкеты презентации не поместились в поля сделки целиком — полный текст:';

/**
 * Обновление существующей «ОП Основная» ОТДЕЛЬНОЙ пачкой из одной команды,
 * после основной пачки отчёта.
 *
 * Зачем отдельно: строка сделки может не вместить очередное длинное текстовое
 * поле, и тогда Битрикс отвечает ошибкой базы («SQL query error») и откатывает
 * записи всей пачки — задачу, «ОП KPI», «ОП История» (garantservisvoronezh,
 * сделка 143623, 15 и 17.12.2026). Отдельно откатывается только сама сделка,
 * а её запись повторяется урезанными вариантами.
 *
 * Пачка, а не прямой вызов: значения полей подготовлены для batch-провода
 * (toBatchSafeText), прямой вызов записал бы `%0A` и `%23` буквально.
 *
 * Никогда не бросает: остальной отчёт уже записан, и ошибка здесь не должна
 * превращать его в «не записан» (повтор задвоил бы задачу и KPI). Каждая
 * неудачная попытка уходит тревогой из библиотеки Битрикса; сделка так и не
 * обновилась — отдельная тревога в Telegram с порталом и сделкой.
 *
 * НЕ @Injectable: живёт рядом с инстансом Битрикса своего портала.
 */
export class BaseDealUpdateWriter {
    private readonly logger = new Logger(BaseDealUpdateWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {}

    /**
     * Все обновления сделок отчёта по очереди; обновления одной сделки
     * сливаются в одно (см. mergeBaseDealUpdates).
     */
    async writeAll(
        updates: ReadonlyArray<BaseDealUpdate | null | undefined>,
    ): Promise<BaseDealUpdateOutcome[]> {
        const outcomes: BaseDealUpdateOutcome[] = [];
        for (const update of mergeBaseDealUpdates(updates)) {
            outcomes.push(await this.write(update));
        }
        return outcomes;
    }

    async write(
        update: BaseDealUpdate | null | undefined,
    ): Promise<BaseDealUpdateOutcome> {
        if (!update) {
            return {
                status: BASE_DEAL_UPDATE_STATUS.skipped,
                variant: null,
                dropped: [],
                error: null,
            };
        }
        const variants = buildBaseDealUpdateVariants(update);
        let lastError = '';
        for (const [index, variant] of variants.entries()) {
            const error = await this.send(update.dealId, variant.fields);
            if (error === null) {
                if (index > 0) await this.reportDegraded(update, variant);
                return {
                    status:
                        index === 0
                            ? BASE_DEAL_UPDATE_STATUS.written
                            : BASE_DEAL_UPDATE_STATUS.degraded,
                    variant: variant.label,
                    dropped: variant.dropped,
                    error: null,
                };
            }
            lastError = error;
            const next = variants[index + 1];
            // Не переполнение строки — урезание не поможет.
            if (!next || !DEAL_ROW_LIMIT_ERROR_TEXT.test(error)) break;
            this.logger.warn(
                `[base-deal] ${this.domain}: сделка ${update.dealId} не записана ` +
                    `(${variant.label}: ${error}) — повторяю: ${next.label}`,
            );
        }
        // Остальной отчёт записан, а сделка — нет: стадия, ответственный,
        // история и анкета остались прежними. { telegram: true } — тревога
        // админам мимо общего уровня транспорта логгера.
        this.logger.error(
            `Отчёт «Звонки»: сделка отчёта НЕ обновлена (${this.domain}, сделка ${update.dealId}) — ` +
                `${lastError}; ${describeDealFieldSizes(update.fields)}`,
            { telegram: true, domain: this.domain, dealId: update.dealId },
        );
        return {
            status: BASE_DEAL_UPDATE_STATUS.failed,
            variant: null,
            dropped: [],
            error: lastError,
        };
    }

    /** Одна команда — своя пачка. Текст ошибки либо null при успехе. */
    private async send(
        dealId: number,
        fields: Partial<IBXDeal>,
    ): Promise<string | null> {
        const cmd = `${BASE_DEAL_UPDATE_CMD_PREFIX}${dealId}`;
        try {
            this.bitrix.batch.deal.update(cmd, dealId, fields);
            const results = await this.bitrix.api.callBatchWithConcurrency(
                1,
                REPORT_BATCH_STRICT,
            );
            return (
                batchCommandErrors(results).find(error => error.cmd === cmd)
                    ?.text ?? null
            );
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }

    private async reportDegraded(
        update: BaseDealUpdate,
        variant: BaseDealUpdateVariant,
    ): Promise<void> {
        this.logger.warn(
            `[base-deal] ${this.domain}: сделка ${update.dealId} записана урезанно ` +
                `(${variant.label}); не записаны: ${variant.dropped.join(', ') || '—'}; ` +
                `анкета в ленту: ${variant.surveyOverflow.length}; ` +
                describeDealFieldSizes(update.fields),
        );
        if (!variant.surveyOverflow.length) return;
        for (const comment of surveyTimelineComments(variant.surveyOverflow)) {
            try {
                await this.bitrix.timeline.addTimelineComment(
                    {
                        ENTITY_TYPE: BitrixEntityType.DEAL,
                        ENTITY_ID: update.dealId,
                        COMMENT: comment,
                    },
                    // Запись не идемпотентна: повтор задвоил бы комментарий.
                    { retries: 0 },
                );
            } catch (error) {
                this.logger.warn(
                    `[base-deal] ${this.domain}: анкета не записана в ленту сделки ` +
                        `${update.dealId}: ${(error as Error).message}`,
                );
                return;
            }
        }
    }
}

/**
 * Полные ответы анкеты → комментарии ленты (прямой вызов, без batch-
 * экранирования), каждый не длиннее {@link TIMELINE_PART_CHARS} символов.
 */
export const surveyTimelineComments = (
    overflow: readonly BaseDealSurveyOverflow[],
): string[] => {
    const blocks = overflow.flatMap(({ title, text }) => {
        // По символам, а не по UTF-16: разрез не рвёт эмодзи пополам.
        const chars = Array.from(`${title}:\n${text}`);
        const parts: string[] = [];
        for (let i = 0; i < chars.length; i += TIMELINE_PART_CHARS) {
            parts.push(chars.slice(i, i + TIMELINE_PART_CHARS).join(''));
        }
        return parts;
    });
    const comments: string[][] = [[SURVEY_TIMELINE_HEADER]];
    let size = SURVEY_TIMELINE_HEADER.length;
    for (const block of blocks) {
        if (size + block.length + 2 > TIMELINE_PART_CHARS) {
            comments.push([]);
            size = 0;
        }
        comments[comments.length - 1].push(block);
        size += block.length + 2;
    }
    // Пустая строка между блоками: помощник отбрасывает пустые строки,
    // поэтому разрыв едет хвостом каждой.
    return comments.map(lines =>
        toTimelineCommentDirect(lines.map(line => `${line}\n`)).trimEnd(),
    );
};
