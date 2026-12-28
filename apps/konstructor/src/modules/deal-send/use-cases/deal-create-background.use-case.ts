import {
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import {
    DealCreateAcceptedDto,
    DealCreateBackgroundDto,
} from '../dto/deal-create-background.dto';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import {
    DEAL_CREATE_JOB_OPTIONS,
    dealCreateLatestKey,
    describeDealSendError,
} from '../lib/deal-send-job.options';
import { DealCreateCompanyService } from '../services/deal-create-company.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import { DealSendPlanService } from '../services/deal-send-plan.service';

/**
 * Новая сделка фоном: конструктор отвечает сразу, Битрикса ждёт очередь.
 *
 * В самом запросе только проверки портала: нет воронки или схемы сделок —
 * отказ сразу. Номер сделки фронт узнаёт из статуса задания. Сделку этой
 * компании уже создают — нажатие присоединяется к тому созданию.
 */
@Injectable()
export class DealCreateBackgroundUseCase {
    private readonly logger = new Logger(DealCreateBackgroundUseCase.name);

    constructor(
        private readonly plan: DealSendPlanService,
        private readonly companies: DealCreateCompanyService,
        private readonly latest: DealSendLatestService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    async execute(
        dto: DealCreateBackgroundDto,
    ): Promise<DealCreateAcceptedDto> {
        const portal = await this.plan.open(dto);
        const { fields, productRows, skipped } = this.plan.planDeal(
            dto,
            portal,
        );
        const creation = this.plan.planCreation(dto, portal, fields);
        const requestKey = await this.companies.join(dto);

        const operationId = await this.enqueue({
            domain: dto.domain,
            requestKey,
            createFields: creation.values,
            finalStageIds: creation.finalStageIds,
            fields,
            productRows,
            snapshot: dto.snapshot,
        });
        this.logger.log(
            `${dto.domain}: создание сделки принято, полей ${Object.keys(fields).length}, строк ${productRows?.length ?? '—'}, operationId ${operationId}, сборка фронта ${dto.clientBuild ?? '—'}`,
        );
        return { operationId, skipped, warnings: creation.warnings };
    }

    /** Поставить создание в очередь: по номеру задания фронт спрашивает статус. */
    private async enqueue(job: DealCreateJobDto): Promise<string> {
        const operationId = randomUUID();
        await this.latest.mark(
            dealCreateLatestKey(job.domain, job.requestKey),
            operationId,
        );
        try {
            await this.dispatcher.dispatch(
                QueueNames.KONSTRUCTOR_DEAL_SEND,
                JobNames.KONSTRUCTOR_DEAL_CREATE,
                job,
                operationId,
                DEAL_CREATE_JOB_OPTIONS,
            );
            return operationId;
        } catch (error) {
            this.logger.error(
                `${job.domain}: создание сделки не поставлено в очередь — ${describeDealSendError(error)}`,
                { telegram: true },
            );
            throw new ServiceUnavailableException(
                'Сделка не создана: очередь не отвечает. Нажмите ещё раз через минуту',
            );
        }
    }
}
