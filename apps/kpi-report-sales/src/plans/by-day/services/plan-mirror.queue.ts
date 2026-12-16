import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/core/redis/redis.service';
import { QueueDispatcherService } from '@/modules/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@/modules/queue/constants/queue-names.enum';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_MIRROR_JOB_OPTIONS,
    PLAN_MIRROR_ROUND_TTL_SECONDS,
    planMirrorRoundKey,
} from '../constants/plan-days.const';
import {
    planMirrorJobId,
    type PlanMirrorJob,
    type PlanMirrorJobKind,
} from '../constants/plan-mirror.const';

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Как поставить задачу. */
export interface PlanMirrorEnqueueOptions {
    /** Отложить на столько (замок портала занят, календарь не готов). */
    delayMs?: number;
}

/**
 * Постановка зеркала в очередь: запись в Битрикс идёт в воркере с
 * повторами, а не в запросе правки и не в тике крона. Задача всегда целая
 * (ростер × все показатели, пишутся только отличия), поэтому у портала
 * достаточно одной ждущей: jobId — портал и номер круга, повторная
 * постановка в том же круге — та же задача. Воркер, начиная запись,
 * открывает новый круг (`beginRound`): правка во время записи ставит новую
 * задачу (она дождётся замка), а не сливается с идущей.
 *
 * Отсрочка воркером (замок занят, календарь не готов) ставится так же —
 * jobId текущего круга: он больше круга идущей задачи воркера (с ней не
 * совпадёт), а с ждущей задачей того же круга (правка, отсрочка другого
 * воркера) сливается. Слилась с неотложенной задачей правки — та
 * выполнится сразу и при сбое отложится сама; момент первого отказа
 * календаря не в данных задачи (Redis по порталу,
 * PlanMirrorCalendarWaitService) — слияние его не теряет. Сбой постановки
 * правку не отменяет — warn, ночное зеркало догонит.
 */
@Injectable()
export class PlanMirrorQueue {
    private readonly logger = new Logger(PlanMirrorQueue.name);

    constructor(
        private readonly dispatcher: QueueDispatcherService,
        private readonly redisService: RedisService,
    ) {}

    /** Поставить зеркало портала; true — поставлено (или уже ждёт). */
    async enqueue(
        domain: string,
        kind: PlanMirrorJobKind,
        options: PlanMirrorEnqueueOptions = {},
    ): Promise<boolean> {
        try {
            const round = await this.currentRound(domain);
            await this.dispatcher.dispatch<PlanMirrorJob>(
                QueueNames.SALES_KPI_REPORT,
                JobNames.SALES_KPI_PLAN_MIRROR,
                { domain, kind },
                planMirrorJobId(domain, round),
                options.delayMs
                    ? { ...PLAN_MIRROR_JOB_OPTIONS, delay: options.delayMs }
                    : PLAN_MIRROR_JOB_OPTIONS,
            );
            return true;
        } catch (error) {
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: зеркало (${kind}) не поставлено в очередь — ${messageOf(error)}`,
            );
            return false;
        }
    }

    /** Воркер начинает запись портала: новый круг задач. */
    async beginRound(domain: string): Promise<void> {
        const client = this.redisService.getClient();
        const key = planMirrorRoundKey(domain);
        await client.incr(key);
        await client.expire(key, PLAN_MIRROR_ROUND_TTL_SECONDS);
    }

    private async currentRound(domain: string): Promise<number> {
        const raw = await this.redisService
            .getClient()
            .get(planMirrorRoundKey(domain));
        const round = Number(raw ?? 0);
        return Number.isInteger(round) && round >= 0 ? round : 0;
    }
}
