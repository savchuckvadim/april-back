import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    QueueLaneAcquire,
    QueueLaneService,
} from '@lib/queue/concurrency/queue-lane.service';

const RETRY_DELAY_MS = 3000;
const WAIT_ALERT_MS = 15 * 60_000;

/** Сколько задание уже ждёт кассу портала. */
export interface PortalLaneWait {
    retries: number;
    firstQueuedAt: number;
    alerted: boolean;
}

export interface PortalLaneJobData {
    domain: string;
    lane?: PortalLaneWait;
}

/**
 * Касса портала: задания одного портала идут по одному, разных — вместе.
 *
 * Касса занята — задание уезжает обратно в очередь с задержкой и не держит
 * место обработчика. Не удалось и переложить — работа идёт без кассы:
 * потерять запуск хуже, чем рискнуть параллелью.
 *
 * Не `@Injectable`: создаётся обработчиком очереди со своим именем кассы.
 */
export class PortalLaneRunner {
    private readonly logger = new Logger(PortalLaneRunner.name);

    constructor(
        private readonly lanes: QueueLaneService,
        /** Имя кассы: одинаковое у очередей, которым нельзя идти вместе. */
        private readonly queue: string,
        /** Начало строк журнала, например `[обзвон ТМЦ]`. */
        private readonly label: string,
    ) {}

    async run<T extends PortalLaneJobData>(
        job: Job<T>,
        work: () => Promise<void>,
    ): Promise<void> {
        const lane = await this.lanes.acquire({
            queue: this.queue,
            lane: job.data.domain,
        });
        if (lane.status !== 'acquired' && (await this.requeue(job, lane))) {
            return;
        }
        try {
            await work();
        } finally {
            if (lane.status === 'acquired') await lane.release();
        }
    }

    /** true — задание переложено, сейчас его выполнять не надо. */
    private async requeue<T extends PortalLaneJobData>(
        job: Job<T>,
        lane: Exclude<QueueLaneAcquire, { status: 'acquired' }>,
    ): Promise<boolean> {
        const { domain, lane: previous } = job.data;
        const wait: PortalLaneWait = {
            retries: (previous?.retries ?? 0) + 1,
            firstQueuedAt: previous?.firstQueuedAt ?? job.timestamp,
            alerted: previous?.alerted ?? false,
        };
        if (!wait.alerted && Date.now() - wait.firstQueuedAt > WAIT_ALERT_MS) {
            wait.alerted = true;
            this.logger.warn(
                `${this.label} ${domain}: ждёт очереди портала дольше ` +
                    `${WAIT_ALERT_MS / 60_000} минут (перекладок ${wait.retries})`,
                { telegram: true, domain },
            );
        }
        if (lane.status === 'unavailable') {
            this.logger.warn(
                `${this.label} ${domain}: очередь портала не проверена (${lane.reason}) — задание переложено`,
                { domain },
            );
        }
        try {
            await job.queue.add(
                job.name,
                { ...job.data, lane: wait },
                {
                    delay: RETRY_DELAY_MS,
                    removeOnComplete: true,
                    removeOnFail: true,
                },
            );
            return true;
        } catch (error) {
            this.logger.error(
                `${this.label} ${domain}: задание не переложено (${(error as Error).message}) — выполняю без очереди портала`,
                { telegram: true, domain },
            );
            return false;
        }
    }
}
