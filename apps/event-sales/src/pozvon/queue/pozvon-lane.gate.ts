import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    QueueLaneAcquire,
    QueueLaneService,
} from '@lib/queue/concurrency/queue-lane.service';
import {
    POZVON_LANE,
    POZVON_LANE_RETRY_DELAY_MS,
    POZVON_LANE_WAIT_ALERT_MS,
} from '../pozvon.const';

/** Сколько задание уже ждёт кассу портала. */
export interface PozvonLaneWait {
    retries: number;
    firstQueuedAt: number;
    alerted: boolean;
}

/** Задание очереди прозвона: у каждого есть портал. */
export interface PozvonLaneJobData {
    domain: string;
    lane?: PozvonLaneWait;
}

/**
 * Касса портала для очередей прозвона: окна запусков из сущностей и части
 * «перезапустить всех» одного портала идут строго по одному.
 *
 * Касса занята — задание не ждёт, занимая место обработчика, а уезжает
 * обратно в очередь с задержкой (как окно ХО в `ColdHooksV2Processor`).
 * Отказа по времени нет: касса не может зависнуть, она истекает сама.
 * Пространство имён своё (`POZVON_LANE`), касса ХО прозвону не мешает.
 */
@Injectable()
export class PozvonLaneGate {
    private readonly logger = new Logger(PozvonLaneGate.name);

    constructor(private readonly lanes: QueueLaneService) {}

    /**
     * Выполнить работу под кассой портала. Касса занята — задание
     * перекладывается, работа не выполняется (её сделает повтор).
     */
    async run<T extends PozvonLaneJobData>(
        job: Job<T>,
        work: () => Promise<void>,
    ): Promise<void> {
        const domain = job.data.domain;
        const lane = await this.lanes.acquire({
            queue: POZVON_LANE,
            lane: domain,
        });
        if (lane.status !== 'acquired' && (await this.requeue(job, lane)))
            return;
        const wait = job.data.lane;
        this.logger.log(
            `[pozvon][касса] ${domain}: задание ${job.name} #${job.id} взяло кассу ` +
                `(ждало ${Date.now() - (wait?.firstQueuedAt ?? job.timestamp)} мс, перекладок ${wait?.retries ?? 0})`,
            { domain },
        );
        try {
            await work();
        } finally {
            if (lane.status === 'acquired') await lane.release();
        }
    }

    /**
     * Касса занята (или Redis не ответил) — задание обратно в очередь.
     * true — переложено. Не удалось и переложить — false: работа идёт без
     * кассы, с ошибкой в Telegram. Потерять запуск хуже, чем рискнуть
     * параллелью.
     */
    private async requeue<T extends PozvonLaneJobData>(
        job: Job<T>,
        lane: Exclude<QueueLaneAcquire, { status: 'acquired' }>,
    ): Promise<boolean> {
        const domain = job.data.domain;
        const previous = job.data.lane;
        const wait: PozvonLaneWait = {
            retries: (previous?.retries ?? 0) + 1,
            firstQueuedAt: previous?.firstQueuedAt ?? job.timestamp,
            alerted: previous?.alerted ?? false,
        };
        if (
            !wait.alerted &&
            Date.now() - wait.firstQueuedAt > POZVON_LANE_WAIT_ALERT_MS
        ) {
            wait.alerted = true;
            this.logger.warn(
                `[pozvon][касса] ${domain}: задание ${job.name} ждёт кассу портала дольше ` +
                    `${POZVON_LANE_WAIT_ALERT_MS / 60_000} минут (перекладок ${wait.retries})`,
                { telegram: true, domain },
            );
        }
        if (lane.status === 'unavailable') {
            this.logger.warn(
                `[pozvon][касса] ${domain}: касса не проверена (${lane.reason}) — задание переложено`,
                { domain },
            );
        }
        try {
            await job.queue.add(
                job.name,
                { ...job.data, lane: wait },
                {
                    delay: POZVON_LANE_RETRY_DELAY_MS,
                    removeOnComplete: true,
                    removeOnFail: true,
                },
            );
            return true;
        } catch (error) {
            this.logger.error(
                `[pozvon][касса] ${domain}: задание не переложено (${(error as Error).message}) — ` +
                    'выполняю без кассы портала',
                { telegram: true, domain },
            );
            return false;
        }
    }
}
