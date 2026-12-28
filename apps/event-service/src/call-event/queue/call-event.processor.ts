import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    annotateCallContext,
    callActor,
    callEntity,
    CallSource,
    runAsManagerAction,
} from '@lib/core/call-context';
import { JobNames, QueueNames } from '@lib/queue';
import { CallingEventDto } from '../dto/calling-event.dto';
import { eventCompanyId } from '../lib/call-event.context';
import { eventFailedText } from '../lib/call-summary.util';
import { CallEventProgress } from '../types/call-event.type';
import { CallEventUseCase } from '../use-cases/call-event.use-case';

/** Ход обработки из задания; первая попытка начинается с пустого. */
const progressOf = (job: Job<CallingEventDto>): CallEventProgress =>
    (job.progress() as CallEventProgress | 0) || { started: [], done: {} };

/**
 * Воркер отчётов менеджеров сервиса. События идут по одному: два отчёта по
 * одной компании, взятые сразу, посчитали бы счётчики от одного значения.
 */
@Injectable()
@Processor(QueueNames.SERVICE_CALL_EVENT)
export class CallEventProcessor {
    private readonly logger = new Logger(CallEventProcessor.name);

    constructor(private readonly useCase: CallEventUseCase) {}

    @Process(JobNames.SERVICE_CALL_EVENT)
    @CallSource(
        `queue:${JobNames.SERVICE_CALL_EVENT}`,
        'Очередь: отчёт отдела сервиса',
    )
    async handle(job: Job<CallingEventDto>): Promise<void> {
        const dto = job.data;
        annotateCallContext(() => ({
            domain: dto.domain,
            entity: callEntity('company', eventCompanyId(dto)),
            actor: callActor(dto.departament.currentUser.ID),
        }));
        // Отчёт обязан дойти: занятый метод Битрикса ждём, а не падаем.
        await runAsManagerAction(() =>
            this.useCase.execute({
                dto,
                key: `${job.timestamp}_${job.id}`,
                receivedAt: new Date(job.timestamp),
                progress: progressOf(job),
                save: progress => job.progress(progress),
            }),
        );
    }

    /** О потерянном отчёте пишем один раз — когда попытки кончились. */
    @OnQueueFailed()
    onFailed(job: Job<CallingEventDto>, error: Error): void {
        const { domain } = job.data;
        // Bull ставит время окончания только вместе с последней попыткой.
        if (!job.finishedOn) {
            this.logger.warn(
                `${domain}: отчёт ${job.id} не обработан, повторим — ${error.message}`,
            );
            return;
        }
        this.logger.error(
            eventFailedText(job.data, progressOf(job), error.message),
            { telegram: true, domain },
        );
    }
}
