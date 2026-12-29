import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import { QueueLaneService } from '@lib/queue/concurrency/queue-lane.service';
import { PortalLaneRunner } from '../../shared/portal-lane.runner';
import {
    TMC_COLD_JOB,
    TMC_COLD_LANE,
    TMC_COLD_LANES,
    TMC_COLD_QUEUE,
} from '../cold-hook-tmc.const';
import type { TmcColdWindowJob } from '../services/tmc-cold-intake.service';
import { TmcColdRunService } from '../services/tmc-cold-run.service';

/** Окна обзвона ТМЦ: порталы вместе, окна одного портала по одному. */
@Injectable()
@Processor(TMC_COLD_QUEUE)
export class TmcColdProcessor {
    private readonly logger = new Logger(TmcColdProcessor.name);
    private readonly lane: PortalLaneRunner;

    constructor(
        private readonly runService: TmcColdRunService,
        lanes: QueueLaneService,
    ) {
        this.lane = new PortalLaneRunner(lanes, TMC_COLD_LANE, '[обзвон ТМЦ]');
    }

    @Process({ name: TMC_COLD_JOB, concurrency: TMC_COLD_LANES })
    @CallSource(`queue:${TMC_COLD_JOB}`, 'Хук: холодный обзвон ТМЦ')
    async handle(job: Job<TmcColdWindowJob>): Promise<void> {
        await this.lane.run(job, () =>
            this.runService.run(job.data.domain, job.data.collected),
        );
    }

    @OnQueueFailed()
    onFailed(job: Job<TmcColdWindowJob>, error: Error): void {
        const domain = job.data?.domain;
        this.logger.error(
            `[обзвон ТМЦ] ${domain}: окно #${job.id} упало — ${error.message}. ` +
                'Отметки «отправлен» нет, запуски дошлёт подстраховка, если она включена.',
            { telegram: true, domain },
        );
    }
}
