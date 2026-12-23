import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { getErrorDetails } from '@/shared';
import { PozvonStageTarget } from '../lib/pozvon-options';
import {
    POZVON_FIELD_CODES,
    pozvonFieldKey,
    pozvonTraceFields,
} from '../lib/pozvon-trace';

/** Пауза между шагами перезапуска, мс. */
export const POZVON_RESTART_PAUSE_MS = 1000;

/** Сколько сделок уходит одним шагом. */
export const POZVON_RESTART_CHUNK = 25;

/** Итог перезапуска пачки. */
export interface PozvonRestartResult {
    /** Сделки, вернувшиеся в стадию прозвона. */
    restarted: number[];
    /** Сделки, застрявшие в промежуточной стадии — им нужен ручной разбор. */
    stuck: number[];
    /** Сделки, которые не сдвинулись вовсе. */
    failed: number[];
}

/** Как перезапускать. */
export interface PozvonRestartOptions {
    /** Сотрудник-бот; 0 — ответственного не менять. */
    botUserId: number;
    /** Отметка времени следа (локаль портала). */
    now: string;
    /** Пауза между шагами; 0 — без паузы (тесты). */
    pauseMs?: number;
}

/**
 * Перезапуск робота автодозвона: сделка уходит в промежуточную стадию и
 * возвращается в стадию прозвона.
 *
 * Робот стартует только на ВХОД в стадию, поэтому «позвонить ещё раз» —
 * это ровно такая пара шагов; на портале её делал отдельный бизнес-процесс
 * по одной сделке.
 *
 * ПОЧЕМУ ДВА ОТДЕЛЬНЫХ ШАГА, А НЕ ОДНА ПАЧКА. Ошибка в одной команде
 * пачки Битрикса откатывает всю пачку, хотя id возвращаются как успешные.
 * Положи оба шага в одну пачку — и при откате сделка осталась бы в
 * промежуточной стадии: робот её не звонит, а в журнале «перезапущено».
 * Поэтому второй шаг отправляется ТОЛЬКО по сделкам, которые действительно
 * сдвинулись первым, и его отказ виден отдельно (`stuck`).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonRestartWriter {
    private readonly logger = new Logger(PozvonRestartWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    /**
     * @param dealIds сделки в стадии прозвона или «Дозвона»
     * @param pozvonStage стадия запуска автодозвона (куда возвращаем)
     * @param restartStage промежуточная стадия (куда уводим)
     */
    async restart(
        dealIds: readonly number[],
        pozvonStage: PozvonStageTarget,
        restartStage: PozvonStageTarget,
        options: PozvonRestartOptions,
    ): Promise<PozvonRestartResult> {
        if (!dealIds.length) return { restarted: [], stuck: [], failed: [] };
        const pauseMs = options.pauseMs ?? POZVON_RESTART_PAUSE_MS;
        this.logger.log(
            `[pozvon][перезапуск] ${this.domain}: сделок ${dealIds.length}, ` +
                `${restartStage.stageId} → пауза ${pauseMs}мс → ${pozvonStage.stageId}`,
            { domain: this.domain },
        );

        const movedOut = await this.moveAll(
            dealIds,
            restartStage,
            'шаг 1',
            () => ({}),
        );
        const failed = dealIds.filter(id => !movedOut.includes(id));
        if (failed.length) {
            this.logger.warn(
                `[pozvon][перезапуск] ${this.domain}: не ушли в промежуточную стадию — ${failed.join(', ')}`,
                { domain: this.domain },
            );
        }
        if (!movedOut.length) return { restarted: [], stuck: [], failed };

        if (pauseMs > 0) await this.pause(pauseMs);

        // Ответственный-бот ставится на шаге 2, вместе с возвратом в стадию
        // прозвона: робот автодозвона работает ТОЛЬКО по сделкам бота. Без
        // этого сделка из «Дозвона» (её ведёт живой менеджер) вернулась бы в
        // «Прозвон» на менеджере и молча не звонилась (урок 22.12.2026).
        // Там же — след: дата и счётчик растут и при перезапуске (до
        // 23.12.2026 перезапуск их не писал, и счётчик считал только отправки).
        const trace = await this.traceOf(movedOut, options.now);
        const movedBack = await this.moveAll(
            movedOut,
            pozvonStage,
            'шаг 2',
            id => ({
                ...(options.botUserId > 0
                    ? { ASSIGNED_BY_ID: String(options.botUserId) }
                    : {}),
                ...trace(id),
            }),
        );
        const stuck = movedOut.filter(id => !movedBack.includes(id));
        if (stuck.length) {
            // Худший исход: сделка вне стадии прозвона, робот молчит.
            // Тревога обязательна — иначе клиент просто перестанет звониться.
            this.logger.error(
                `[pozvon][перезапуск] ${this.domain}: сделки застряли в стадии ` +
                    `${restartStage.stageId} и НЕ вернулись в прозвон — ${stuck.join(', ')}. ` +
                    'Робот автодозвона по ним не работает, нужен ручной возврат.',
                { telegram: true, domain: this.domain },
            );
        }
        this.logger.log(
            `[pozvon][перезапуск] ${this.domain}: перезапущено ${movedBack.length}, ` +
                `застряло ${stuck.length}, не сдвинулось ${failed.length}`,
            { domain: this.domain },
        );
        return { restarted: movedBack, stuck, failed };
    }

    /**
     * След по каждой сделке: дата и счётчик от ТЕКУЩЕГО значения. Счётчик
     * не прочитался — пишем только дату: иначе он молча сбросился бы в 1.
     */
    private async traceOf(
        dealIds: readonly number[],
        now: string,
    ): Promise<(dealId: number) => Record<string, string | number>> {
        const countKey = pozvonFieldKey(
            this.portal,
            'deal',
            POZVON_FIELD_CODES.count,
        );
        if (!countKey) {
            return () => pozvonTraceFields(this.portal, 'deal', null, now);
        }
        try {
            const rows = await this.bitrix.deal.all(
                { '=ID': [...dealIds] } as never,
                ['ID', countKey],
            );
            const byId = new Map(
                rows.map(row => [
                    Number(row.ID),
                    row as unknown as Record<string, unknown>,
                ]),
            );
            return id =>
                pozvonTraceFields(
                    this.portal,
                    'deal',
                    byId.get(id) ?? null,
                    now,
                );
        } catch (error) {
            this.logger.warn(
                `[pozvon][перезапуск] ${this.domain}: счётчик сделок не прочитан ` +
                    `(${getErrorDetails(error).message}) — пишу только дату запуска`,
                { domain: this.domain },
            );
            return () => {
                const fields = pozvonTraceFields(
                    this.portal,
                    'deal',
                    null,
                    now,
                );
                delete fields[countKey];
                return fields;
            };
        }
    }

    /**
     * Переводит сделки в стадию частями. Возвращает те, что действительно
     * сдвинулись: по ним и только по ним пойдёт следующий шаг.
     *
     * Часть на 25 команд: ошибка в одной откатывает всю, поэтому мельче
     * часть — меньше сделок теряет шаг из-за соседа.
     */
    private async moveAll(
        dealIds: readonly number[],
        stage: PozvonStageTarget,
        step: string,
        extra: (dealId: number) => Record<string, string | number>,
    ): Promise<number[]> {
        const moved: number[] = [];
        for (let i = 0; i < dealIds.length; i += POZVON_RESTART_CHUNK) {
            const chunk = dealIds.slice(i, i + POZVON_RESTART_CHUNK);
            try {
                await Promise.all(
                    chunk.map(id =>
                        this.bitrix.deal.update(
                            id,
                            this.fieldsOf(stage, extra(id)),
                        ),
                    ),
                );
                moved.push(...chunk);
            } catch (error) {
                // Часть упала целиком — проверяем сделки поштучно, иначе
                // из-за одной плохой сделки шаг потеряли бы все 25.
                this.logger.warn(
                    `[pozvon][перезапуск] ${this.domain} ${step}: часть упала ` +
                        `(${getErrorDetails(error).message}) — перебираю по одной`,
                    { domain: this.domain },
                );
                for (const id of chunk) {
                    if (await this.moveOne(id, stage, step, extra(id)))
                        moved.push(id);
                }
            }
        }
        return moved;
    }

    /** Одна сделка: true — стадия записана. */
    private async moveOne(
        dealId: number,
        stage: PozvonStageTarget,
        step: string,
        extra: Record<string, string | number>,
    ): Promise<boolean> {
        try {
            await this.bitrix.deal.update(dealId, this.fieldsOf(stage, extra));
            return true;
        } catch (error) {
            this.logger.warn(
                `[pozvon][перезапуск] ${this.domain} ${step}: сделка ${dealId} не сдвинулась ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain, dealId },
            );
            return false;
        }
    }

    private fieldsOf(
        stage: PozvonStageTarget,
        extra: Record<string, string | number>,
    ): Partial<IBXDeal> {
        return {
            CATEGORY_ID: stage.categoryId,
            STAGE_ID: stage.stageId,
            ...extra,
        };
    }

    private pause(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
