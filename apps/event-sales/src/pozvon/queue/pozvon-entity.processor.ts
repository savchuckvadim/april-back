import { Injectable, Logger } from '@nestjs/common';
import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { CallSource } from '@lib/core/call-context';
import { POZVON_JOBS, POZVON_LANES, POZVON_QUEUES } from '../pozvon.const';
import { collapseLaunches } from '../lib/pozvon-targets';
import { PozvonEntityWindowJob } from '../services/pozvon-intake.service';
import { PozvonLaunchRegistry } from '../services/pozvon-launch.registry';
import { PozvonRunService } from '../services/pozvon-run.service';
import { PozvonLaneGate } from './pozvon-lane.gate';

/**
 * Окна запусков прозвона из сущностей: порталы — параллельно, окна одного
 * портала — по одному (касса `PozvonLaneGate`).
 */
@Injectable()
@Processor(POZVON_QUEUES.entity)
export class PozvonEntityProcessor {
    private readonly logger = new Logger(PozvonEntityProcessor.name);

    constructor(
        private readonly gate: PozvonLaneGate,
        private readonly runService: PozvonRunService,
        private readonly registry: PozvonLaunchRegistry,
    ) {}

    @Process({ name: POZVON_JOBS.entityWindow, concurrency: POZVON_LANES })
    @CallSource(
        `queue:${POZVON_JOBS.entityWindow}`,
        'Прозвон: окно запусков из сущностей',
    )
    async handle(job: Job<PozvonEntityWindowJob>): Promise<void> {
        await this.gate.run(job, () => this.process(job));
    }

    @OnQueueFailed()
    onFailed(job: Job<PozvonEntityWindowJob>, error: Error): void {
        // Метки в карточках остались — запуски дошлёт подстраховка.
        this.logger.error(
            `[pozvon][окно] ${job.data?.domain ?? '?'}: окно #${job.id} упало — ${error.message}. ` +
                'Метки «поставлен в очередь» остались, запуски дошлёт подстраховка (если включена).',
            { telegram: true, domain: job.data?.domain },
        );
    }

    private async process(job: Job<PozvonEntityWindowJob>): Promise<void> {
        const { domain } = job.data;
        const { unique, collapsed } = collapseLaunches(job.data.launches);
        const targets = unique.map(launch => launch.target);
        this.logger.log(
            `[pozvon][окно] ${domain} #${job.id}: запусков ${job.data.launches.length}, ` +
                `клиентов ${unique.length}` +
                (collapsed.length
                    ? `, схлопнуто повторов ${collapsed.length} (${collapsed.map(l => l.launchId).join(', ')})`
                    : ''),
            { domain },
        );
        try {
            const result = await this.runService.run(domain, targets, {
                label: `окно #${job.id}`,
                clearMarkers: true,
            });
            this.logger.log(
                `[pozvon][окно] ${domain} #${job.id}: готово — отправка ${result.plan.toSend}, ` +
                    `перезапуск ${result.plan.toRestart}, пропуск ${result.plan.skipped}, ` +
                    `не записалось ${result.failed.length}; запуски ${unique.map(l => l.launchId).join(', ')}`,
                { domain },
            );
        } finally {
            // Отработал или упал — запуск больше не «ждёт очереди»: упавшие
            // подберёт подстраховка по метке.
            await this.registry.clear(domain, targets);
        }
    }
}
