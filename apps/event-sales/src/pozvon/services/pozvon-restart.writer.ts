import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonStageTarget } from '../lib/pozvon-options';
import {
    POZVON_FIELD_CODES,
    pozvonFieldKey,
    pozvonTraceFields,
} from '../lib/pozvon-trace';
import {
    PozvonFields,
    PozvonRow,
    PozvonVerifiedWriter,
} from './pozvon-verified.writer';

/** Пауза между шагами перезапуска, мс. */
export const POZVON_RESTART_PAUSE_MS = 1000;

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
 * Шаги — ОТДЕЛЬНЫЕ пакеты, и второй идёт только по сделкам, которые
 * первый ДЕЙСТВИТЕЛЬНО сдвинул (проверено чтением): ошибка базы в одной
 * команде пакета откатывает весь пакет, хотя Битрикс отвечает успехом
 * (17.12.2026). Без проверки откат шага 2 оставил бы сделки в промежуточной
 * стадии — робот их не звонит, а в журнале «перезапущено».
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonRestartWriter {
    private readonly logger = new Logger(PozvonRestartWriter.name);
    private readonly writer: PozvonVerifiedWriter;

    constructor(
        bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {
        this.writer = new PozvonVerifiedWriter(bitrix, domain);
    }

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
        const countKey = pozvonFieldKey(
            this.portal,
            'deal',
            POZVON_FIELD_CODES.count,
        );
        this.logger.log(
            `[pozvon][перезапуск] ${this.domain}: сделок ${dealIds.length}, ` +
                `${restartStage.stageId} → пауза ${pauseMs}мс → ${pozvonStage.stageId}`,
            { domain: this.domain },
        );

        // Шаг 1. Счётчик читается тем же чтением, что проверяет шаг: шаг 1
        // его не меняет, и второй раз за ним ходить незачем.
        const out = await this.writer.update(
            'deal',
            dealIds.map(id => ({ id, fields: stageFields(restartStage) })),
            {
                verify: ['STAGE_ID'],
                select: countKey ? [countKey] : [],
                label: 'перезапуск, шаг 1',
            },
        );
        const movedOut = out.ok;
        const failed = out.failed;
        if (failed.length) {
            this.logger.warn(
                `[pozvon][перезапуск] ${this.domain}: не ушли в промежуточную стадию — ${failed.join(', ')}`,
                { domain: this.domain },
            );
        }
        if (!movedOut.length) return { restarted: [], stuck: [], failed };

        if (pauseMs > 0) await this.pause(pauseMs);

        // Шаг 2. Ответственный-бот ставится здесь, вместе с возвратом в
        // стадию прозвона: робот работает ТОЛЬКО по сделкам бота (урок
        // 22.12.2026). Здесь же след: дата и счётчик растут и при
        // перезапуске (до 23.12.2026 перезапуск их не писал).
        const back = await this.writer.update(
            'deal',
            movedOut.map(id => ({
                id,
                fields: {
                    ...stageFields(pozvonStage),
                    ...(options.botUserId > 0
                        ? { ASSIGNED_BY_ID: String(options.botUserId) }
                        : {}),
                    ...this.traceOf(out.rows.get(id), countKey, options.now),
                },
            })),
            {
                verify: [
                    'STAGE_ID',
                    'ASSIGNED_BY_ID',
                    ...(countKey ? [countKey] : []),
                ],
                label: 'перезапуск, шаг 2',
            },
        );
        const stuck = back.failed;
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
            `[pozvon][перезапуск] ${this.domain}: перезапущено ${back.ok.length}, ` +
                `застряло ${stuck.length}, не сдвинулось ${failed.length}`,
            { domain: this.domain },
        );
        return { restarted: back.ok, stuck, failed };
    }

    /**
     * След для шага 2 от прочитанного значения счётчика. Сделку прочитать
     * не удалось — пишем только дату: иначе счётчик молча сбросился бы в 1.
     */
    private traceOf(
        row: PozvonRow | undefined,
        countKey: string | null,
        now: string,
    ): PozvonFields {
        const fields = pozvonTraceFields(this.portal, 'deal', row ?? null, now);
        if (countKey && row === undefined) delete fields[countKey];
        return fields;
    }

    private pause(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

const stageFields = (stage: PozvonStageTarget): PozvonFields => ({
    CATEGORY_ID: stage.categoryId,
    STAGE_ID: stage.stageId,
});
