import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { getErrorDetails } from '@/shared';
import { ColdBaseStageTarget } from '../../lib/cold-flow-options';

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
        private readonly domain: string,
    ) {}

    /**
     * @param dealIds сделки в стадии прозвона
     * @param pozvonStage стадия запуска автодозвона (куда возвращаем)
     * @param restartStage промежуточная стадия (куда уводим)
     * @param pauseMs пауза между шагами; 0 — без паузы (тесты)
     * @param botUserId сотрудник-бот; 0 — ответственного не менять
     */
    async restart(
        dealIds: readonly number[],
        pozvonStage: ColdBaseStageTarget,
        restartStage: ColdBaseStageTarget,
        pauseMs: number = POZVON_RESTART_PAUSE_MS,
        botUserId = 0,
    ): Promise<PozvonRestartResult> {
        if (!dealIds.length) {
            return { restarted: [], stuck: [], failed: [] };
        }
        this.logger.log(
            `[pozvon][restart] ${this.domain}: сделок ${dealIds.length}, ` +
                `${restartStage.stageId} → пауза ${pauseMs}мс → ${pozvonStage.stageId}`,
        );

        const movedOut = await this.moveAll(dealIds, restartStage, 'шаг 1');
        const failed = dealIds.filter(id => !movedOut.includes(id));
        if (failed.length) {
            this.logger.warn(
                `[pozvon][restart] ${this.domain}: не ушли в промежуточную стадию — ${failed.join(', ')}`,
                { domain: this.domain },
            );
        }
        if (!movedOut.length) return { restarted: [], stuck: [], failed };

        if (pauseMs > 0) await this.pause(pauseMs);

        // Ответственный-бот ставится на шаге 2, вместе с возвратом в стадию
        // прозвона: робот автодозвона работает ТОЛЬКО по сделкам бота. Без
        // этого сделка из «Дозвона» (её ведёт живой менеджер) вернулась бы в
        // «Прозвон» на менеджере и молча не звонилась (урок 22.12.2026).
        // На шаге 1 менять ответственного незачем: сделка уходит из прозвона.
        const movedBack = await this.moveAll(
            movedOut,
            pozvonStage,
            'шаг 2',
            botUserId,
        );
        const stuck = movedOut.filter(id => !movedBack.includes(id));
        if (stuck.length) {
            // Худший исход: сделка вне стадии прозвона, робот молчит.
            // Тревога обязательна — иначе клиент просто перестанет звониться.
            this.logger.error(
                `[pozvon][restart] ${this.domain}: сделки застряли в стадии ` +
                    `${restartStage.stageId} и НЕ вернулись в прозвон — ${stuck.join(', ')}. ` +
                    'Робот автодозвона по ним не работает, нужен ручной возврат.',
                { telegram: true, domain: this.domain },
            );
        }
        this.logger.log(
            `[pozvon][restart] ${this.domain}: перезапущено ${movedBack.length}, ` +
                `застряло ${stuck.length}, не сдвинулось ${failed.length}`,
        );
        return { restarted: movedBack, stuck, failed };
    }

    /**
     * Переводит сделки в стадию пачками. Возвращает те, что действительно
     * сдвинулись: по ним и только по ним пойдёт следующий шаг.
     *
     * Пачка на 25 команд: ошибка в одной откатывает всю, поэтому мельче
     * пачка — меньше сделок теряет шаг из-за соседа.
     */
    private async moveAll(
        dealIds: readonly number[],
        stage: ColdBaseStageTarget,
        step: string,
        botUserId = 0,
    ): Promise<number[]> {
        const moved: number[] = [];
        for (let i = 0; i < dealIds.length; i += POZVON_RESTART_CHUNK) {
            const chunk = dealIds.slice(i, i + POZVON_RESTART_CHUNK);
            try {
                await Promise.all(
                    chunk.map(id =>
                        this.bitrix.deal.update(id, {
                            CATEGORY_ID: stage.categoryId,
                            STAGE_ID: stage.stageId,
                            ...(botUserId > 0
                                ? { ASSIGNED_BY_ID: String(botUserId) }
                                : {}),
                        }),
                    ),
                );
                moved.push(...chunk);
            } catch (error) {
                // Пачка упала целиком — проверяем сделки поштучно, иначе
                // из-за одной плохой сделки шаг потеряли бы все 25.
                this.logger.warn(
                    `[pozvon][restart] ${this.domain} ${step}: пачка упала ` +
                        `(${getErrorDetails(error).message}) — перебираю по одной`,
                    { domain: this.domain },
                );
                for (const id of chunk) {
                    if (await this.moveOne(id, stage, step, botUserId)) {
                        moved.push(id);
                    }
                }
            }
        }
        return moved;
    }

    /** Одна сделка: true — стадия записана. */
    private async moveOne(
        dealId: number,
        stage: ColdBaseStageTarget,
        step: string,
        botUserId = 0,
    ): Promise<boolean> {
        try {
            await this.bitrix.deal.update(dealId, {
                CATEGORY_ID: stage.categoryId,
                STAGE_ID: stage.stageId,
                ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
            });
            return true;
        } catch (error) {
            this.logger.warn(
                `[pozvon][restart] ${this.domain} ${step}: сделка ${dealId} не сдвинулась ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
            return false;
        }
    }

    private pause(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
