import { Injectable, Logger } from '@nestjs/common';
import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import { POZVON_JOBS, POZVON_LANES, POZVON_QUEUES } from '../pozvon.const';
import {
    PozvonRestartAllChunkJob,
    PozvonRestartAllPlanJob,
    PozvonRestartAllService,
} from '../services/pozvon-restart-all.service';
import { PozvonRunService } from '../services/pozvon-run.service';
import { PozvonLaneGate } from './pozvon-lane.gate';

/**
 * Очередь «перезапустить всех»: сбор пачки и её части. Сбор только читает
 * и кассу не держит; часть пишет — под кассой портала, общей с окнами
 * запусков из сущностей.
 */
@Injectable()
@Processor(POZVON_QUEUES.restartAll)
export class PozvonRestartAllProcessor {
    private readonly logger = new Logger(PozvonRestartAllProcessor.name);

    constructor(
        private readonly gate: PozvonLaneGate,
        private readonly restartAll: PozvonRestartAllService,
        private readonly runService: PozvonRunService,
    ) {}

    @Process({ name: POZVON_JOBS.restartAllPlan, concurrency: 1 })
    @CallSource(
        `queue:${POZVON_JOBS.restartAllPlan}`,
        'Прозвон: сбор «перезапустить всех»',
    )
    async plan(job: Job<PozvonRestartAllPlanJob>): Promise<void> {
        await this.restartAll.plan(job.data);
    }

    @Process({ name: POZVON_JOBS.restartAllChunk, concurrency: POZVON_LANES })
    @CallSource(
        `queue:${POZVON_JOBS.restartAllChunk}`,
        'Прозвон: часть «перезапустить всех»',
    )
    async chunk(job: Job<PozvonRestartAllChunkJob>): Promise<void> {
        await this.gate.run(job, async () => {
            const { domain, targets, index, total } = job.data;
            try {
                await this.runService.run(domain, targets, {
                    label: `пачка ${index + 1}/${total}`,
                    restartOnly: true,
                });
            } finally {
                // Упавшая часть тоже засчитывается: иначе защита от второго
                // запуска провисела бы до истечения TTL (6 часов).
                await this.restartAll.chunkDone(job.data);
            }
        });
    }

    @OnQueueFailed()
    onFailed(
        job: Job<PozvonRestartAllPlanJob | PozvonRestartAllChunkJob>,
        error: Error,
    ): void {
        this.logger.error(
            `[pozvon][пачка] ${job.data?.domain ?? '?'}: задание ${job.name} #${job.id} упало — ${error.message}`,
            { telegram: true, domain: job.data?.domain },
        );
    }
}
