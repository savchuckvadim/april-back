import { randomUUID } from 'crypto';
import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bull';
import {
    EventSilentJobManagerHandler,
    EventSilentJobManagerService,
    SILENCE_EVENT_PREFIX,
} from '@lib/core/event-silence';
import { JobNames } from '@lib/queue';
import { EnumColdCallIsTmc } from '../../cold-hook-v2/dto/cold.dto';
import { IColdCallData } from '../../cold-hook-v2/type/cold-hook-silence.interface';
import { PortalLaneJobData } from '../../shared/portal-lane.runner';
import { XoLaunchRegistryService } from '../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { xoLaunchEntityKey } from '../../shared/xo-dispatch/launch/xo-launch.rule';
import {
    TMC_COLD_JOB,
    TMC_COLD_QUEUE,
    tmcLaunchScope,
} from '../cold-hook-tmc.const';
import { TmcColdCallQueryDto } from '../dto/tmc-cold-call.dto';

/** Задание очереди: запуски одного окна тишины. */
export interface TmcColdWindowJob extends PortalLaneJobData {
    collected: Record<string, IColdCallData>;
}

/**
 * Приём обзвона ТМЦ — от бизнес-процесса и от крона подстраховки. Запуск
 * ложится в окно тишины, окно — в свою очередь; там портал обрабатывает
 * окна по одному.
 */
@Injectable()
export class TmcColdIntakeService {
    private readonly logger = new Logger(TmcColdIntakeService.name);

    constructor(
        private readonly silence: EventSilentJobManagerService,
        private readonly launches: XoLaunchRegistryService,
        @InjectQueue(TMC_COLD_QUEUE)
        private readonly queue: Queue<TmcColdWindowJob>,
    ) {}

    /** Возвращает номер запуска. */
    async accept(domain: string, dto: TmcColdCallQueryDto): Promise<string> {
        const launch = { id: randomUUID(), acceptedAt: Date.now() };
        await this.silence.handle<IColdCallData>({
            keyPrefix: `XO_TMC_${domain.replace(/\./g, '_')}`,
            data: {
                entityType: dto.entityType,
                entityId: dto.entityId,
                responsible: dto.responsible,
                created: dto.created,
                deadline: dto.deadline,
                name: dto.name,
                force: dto.force,
                isTmc: EnumColdCallIsTmc.Y,
                launch,
            },
            jobName: JobNames.EVENT_COLD_CALL_TMC,
            domain,
        });
        // Строго ПОСЛЕ окна: без него отметка целый час не давала бы
        // подстраховке дослать потерянный запуск.
        await this.launches.markPending(
            tmcLaunchScope(domain),
            xoLaunchEntityKey(dto.entityType, dto.entityId),
            launch,
        );
        this.logger.log(
            `[обзвон ТМЦ] ${domain} ${dto.entityType}=${dto.entityId}: принят запуск ${launch.id}`,
            { domain },
        );
        return launch.id;
    }

    /**
     * Окно закрылось — в очередь. Без `{ async: true }`: тогда событие не
     * ждали бы, и ошибка постановки терялась.
     */
    @OnEvent(`${SILENCE_EVENT_PREFIX}:${JobNames.EVENT_COLD_CALL_TMC}`)
    async onWindow(
        data: EventSilentJobManagerHandler<IColdCallData>,
    ): Promise<void> {
        await this.queue.add(
            TMC_COLD_JOB,
            { domain: data.payload.domain, collected: data.collected },
            { removeOnComplete: true, removeOnFail: true },
        );
    }
}
