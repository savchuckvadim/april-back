import { Logger } from '@nestjs/common';
import type { ReclaimedJobs, StrictQueueWorker } from './strict-queue-worker';

/**
 * Приём строгой очереди. Прежний владелец мог исчезнуть посреди задачи или
 * сразу после того, как Redis отдал ему следующую: такая задача осталась в
 * active. Проверка зависших задач Bull вернула бы её через 30–60 с — уже
 * после тех, что стояли за ней. Поэтому новый владелец сначала возвращает её
 * в начало очереди и только потом начинает разбор.
 */
export class StrictQueueTakeover {
    private readonly logger = new Logger(StrictQueueTakeover.name);

    constructor(
        private readonly worker: StrictQueueWorker,
        private readonly ownerKey: string,
        private readonly ownerToken: string,
        private readonly retryMs: number,
    ) {}

    /**
     * Дождаться, пока после прежнего владельца ничего не останется, или
     * владение уйдёт.
     *
     * Своего предела у ожидания нет: блокировку задачи продлевает только тот,
     * кто её выполняет. Он жив — ждём конца задачи, умер — блокировка
     * истечёт сама.
     */
    async run(stillOurs: () => boolean): Promise<void> {
        let waiting = false;
        while (stillOurs()) {
            const jobs = await this.worker.reclaimJobs(
                this.ownerKey,
                this.ownerToken,
            );
            if (jobs?.locked === 0) {
                this.report(jobs);
                return;
            }
            if (jobs && !waiting) {
                waiting = true;
                this.logger.log(
                    `очередь ${this.worker.name}: ждём задачу прежнего владельца`,
                );
            }
            await this.pause();
        }
    }

    private report({ returned, exhausted }: ReclaimedJobs): void {
        if (returned > 0) {
            this.logger.warn(
                `очередь ${this.worker.name}: после прежнего владельца возвращено в начало очереди задач: ${returned}`,
            );
        }
        if (exhausted > 0) {
            this.logger.warn(
                `очередь ${this.worker.name}: прерваны слишком много раз и больше не запустятся: ${exhausted} — Bull отметит их упавшими`,
            );
        }
    }

    private pause(): Promise<void> {
        return new Promise(resolve => {
            setTimeout(resolve, this.retryMs).unref();
        });
    }
}
