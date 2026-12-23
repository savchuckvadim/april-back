import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import {
    EventSilentJobManagerHandler,
    EventSilentJobManagerService,
    SILENCE_EVENT_PREFIX,
} from '@lib/core/event-silence';
import { JobNames } from '@lib/queue';
import { POZVON_JOBS, POZVON_QUEUES } from '../pozvon.const';
import {
    PozvonLaunch,
    PozvonLaunchSource,
    PozvonTarget,
    pozvonTargetKey,
} from '../lib/pozvon-targets';
import { PozvonLaneJobData } from '../queue/pozvon-lane.gate';
import { PozvonLaunchRegistry } from './pozvon-launch.registry';

/** Задание очереди окон: запуски одного окна тишины. */
export interface PozvonEntityWindowJob extends PozvonLaneJobData {
    launches: PozvonLaunch[];
}

/**
 * Приём запусков прозвона из сущности — от БП (контроллер) и от крона
 * подстраховки: оба идут сюда.
 *
 * Как у холодного обзвона, но своим путём (модуль удаляется целиком):
 * запуск ложится в окно тишины (1,5 с), окно — в свою очередь, а там касса
 * портала пропускает окна по одному. Сотни запусков из портала разом не
 * отклоняются, а ждут своей очереди; повтор того же клиента в одном окне
 * схлопывается.
 */
@Injectable()
export class PozvonIntakeService {
    private readonly logger = new Logger(PozvonIntakeService.name);

    constructor(
        private readonly silentManager: EventSilentJobManagerService,
        private readonly registry: PozvonLaunchRegistry,
        @InjectQueue(POZVON_QUEUES.entity)
        private readonly queue: Queue<PozvonEntityWindowJob>,
    ) {}

    /** Принять запуск: в окно тишины и в список «принято». */
    async accept(
        domain: string,
        target: PozvonTarget,
        source: PozvonLaunchSource,
    ): Promise<PozvonLaunch> {
        const launch: PozvonLaunch = {
            target,
            launchId: randomUUID(),
            source,
            acceptedAt: Date.now(),
        };
        await this.silentManager.handle<PozvonLaunch>({
            keyPrefix: `POZVON_entity_${domain.replace(/\./g, '_')}`,
            data: launch,
            jobName: JobNames.EVENT_POZVON_ENTITY,
            domain,
        });
        // Строго ПОСЛЕ постановки: не попал запуск в окно — отметка не
        // нужна, иначе подстраховка два часа не досылала бы потерянный.
        await this.registry.markPending(domain, target, launch.launchId);
        this.logger.log(
            `[pozvon][приём] ${domain} ${pozvonTargetKey(target)}: запуск ${launch.launchId} ` +
                `(${source === 'rescue' ? 'повтор подстраховки' : 'вебхук'}) — в окно тишины`,
            { domain, launchId: launch.launchId, source },
        );
        return launch;
    }

    /**
     * Окно тишины закрылось — передаём его в свою очередь. Сами здесь не
     * работаем: сборщики окон общие для всех хуков (EVENT_SILENCE_GUIDE.md).
     * Без `{ async: true }`: иначе событие не ждут, и ошибка постановки
     * терялась бы.
     */
    @OnEvent(`${SILENCE_EVENT_PREFIX}:${JobNames.EVENT_POZVON_ENTITY}`)
    async onWindow(
        data: EventSilentJobManagerHandler<PozvonLaunch>,
    ): Promise<void> {
        const launches = Object.values(data.collected);
        const domain = data.payload.domain;
        this.logger.log(
            `[pozvon][окно] ${domain}: запусков ${launches.length} → очередь`,
            { domain },
        );
        await this.queue.add(
            POZVON_JOBS.entityWindow,
            { domain, launches },
            { removeOnComplete: true, removeOnFail: true },
        );
    }
}
