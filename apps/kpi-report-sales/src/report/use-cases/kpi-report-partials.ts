import type { Logger } from '@nestjs/common';
import {
    writeKpiReportPartial,
    type KpiReportResultTarget,
} from '../cache/kpi-report-result.writer';
import type { ReportResultCacheService } from '../cache/report-result-cache.service';
import { KPI_REPORT_LOG_TAG } from '../constants/report-queue.const';
import type {
    KpiReportPartialListener,
    KpiReportPartialResult,
} from '../types/kpi-report-partial.type';

/**
 * Промежуточные ответы одного расчёта KPI-отчёта (контракт partial, та же
 * схема, что у дайджеста): сначала конверт `partial` (короткий TTL) в ключ
 * итога — кэшем расчёта, у обычной задачи в режиме хранилища `on` он под
 * защитой «Пересчитать» (`guarded`: идёт пересчёт — не пишется), — затем
 * слушатель (воркер шлёт WS всем сокетам ключа и сам молчит, если задача
 * устарела). Итог (`setReady`) пишется после и ложится поверх: вызывающий
 * дожидается `publish`, прежде чем считать дальше.
 *
 * Готовое предварительное НИКОГДА не пишется как ready (П19 ревью): второй
 * зритель или опрос получили бы его за окончательное.
 *
 * Нет слушателя (клиент без `progressive`) — выключен: ничего не пишет и не
 * шлёт, расчёт идёт как раньше (`enabled` — ждать ли досылку вовсе).
 * Публикация fail-open: сбой записи или отправки не роняет расчёт итога.
 * Досылка живёт в памяти процесса: при выкладке посреди расчёта итог не
 * придёт, промежуточный конверт истечёт за свой TTL, следующий опрос
 * поставит расчёт заново. Не Injectable: живёт один расчёт.
 */
export class KpiReportPartials {
    constructor(
        private readonly cache: ReportResultCacheService | undefined,
        private readonly target: KpiReportResultTarget,
        private readonly listener: KpiReportPartialListener | undefined,
        private readonly logger: Pick<Logger, 'warn'>,
    ) {}

    /** Клиент показывает промежуточные ответы. */
    get enabled(): boolean {
        return this.listener !== undefined;
    }

    async publish(partial: KpiReportPartialResult): Promise<void> {
        const listener = this.listener;
        if (!listener) return;
        // Одно время на конверт и на WS: фронт узнаёт ту же запись.
        const generatedAt = new Date();
        try {
            if (this.cache) {
                await writeKpiReportPartial(
                    this.cache,
                    this.target,
                    partial,
                    generatedAt,
                );
            }
            await listener(partial, generatedAt);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `${KPI_REPORT_LOG_TAG} ${this.target.domain}: промежуточный ответ не отправлен — ${message}`,
            );
        }
    }
}
