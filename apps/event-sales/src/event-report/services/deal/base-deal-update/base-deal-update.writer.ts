import { Logger } from '@nestjs/common';
import { toTimelineCommentDirect } from '@lib/bitrix/consts/timeline.consts';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { REPORT_BATCH_STRICT } from '../../../lib/event-report-batch';
import {
    BITRIX_ROLLBACK_ERROR_TEXT,
    batchCommandErrors,
} from '../../../lib/event-report-batch-rollback';
import { BaseDealUpdate } from './base-deal-update.types';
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
 * неудачная попытка уходит тревогой из библиотеки Битрикса, итог — в лог.
 *
 * НЕ @Injectable: живёт рядом с инстансом Битрикса своего портала.
 */
export class BaseDealUpdateWriter {
    private readonly logger = new Logger(BaseDealUpdateWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {}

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
            if (!next || !BITRIX_ROLLBACK_ERROR_TEXT.test(error)) break;
            this.logger.warn(
                `[base-deal] ${this.domain}: сделка ${update.dealId} не записана ` +
                    `(${variant.label}: ${error}) — повторяю: ${next.label}`,
            );
        }
        this.logger.error(
            `[base-deal] ${this.domain}: сделка ${update.dealId} не обновлена отчётом: ` +
                `${lastError}; ${describeDealFieldSizes(update.fields)}`,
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
                        ENTITY_TYPE: 'deal',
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
        const block = `${title}:\n${text}`;
        const parts: string[] = [];
        for (let i = 0; i < block.length; i += TIMELINE_PART_CHARS) {
            parts.push(block.slice(i, i + TIMELINE_PART_CHARS));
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
