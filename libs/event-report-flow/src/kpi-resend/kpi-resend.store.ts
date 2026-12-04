import { Injectable } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import { EVENT_REPORT_JOURNAL_TTL_SECONDS } from '../journal/event-report-journal.const';
import { KpiResendMode, KpiResendState } from './kpi-resend.types';

const kpiResendKey = (
    domain: string,
    operationId: string,
    mode: KpiResendMode,
): string => `event-report-journal:kpi-resend:${domain}:${operationId}:${mode}`;

/**
 * Состояние «Дослать KPI» по отчёту: одно на отчёт и шаг (предпросмотр,
 * запись) — повторное нажатие видит идущий запуск, а не ставит второй.
 * Хранится столько же, сколько журнал отчёта.
 */
@Injectable()
export class KpiResendStore {
    constructor(private readonly redis: RedisService) {}

    async write(state: KpiResendState): Promise<KpiResendState> {
        await this.redis
            .getClient()
            .set(
                kpiResendKey(state.domain, state.operationId, state.mode),
                JSON.stringify(state),
                'EX',
                EVENT_REPORT_JOURNAL_TTL_SECONDS,
            );
        return state;
    }

    async read(
        domain: string,
        operationId: string,
        mode: KpiResendMode,
    ): Promise<KpiResendState | null> {
        const raw = await this.redis
            .getClient()
            .get(kpiResendKey(domain, operationId, mode));
        if (!raw) return null;
        try {
            return JSON.parse(raw) as KpiResendState;
        } catch {
            return null;
        }
    }
}
