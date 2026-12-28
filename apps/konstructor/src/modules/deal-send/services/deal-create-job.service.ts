import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { BitrixService } from '@lib/bitrix';
import { PBXService } from '@lib/pbx';
import { InnerDealService } from '../../inner-deal/services/inner-deal.service';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import {
    dealCreateLatestKey,
    dealSendLatestKey,
    describeDealSendError,
} from '../lib/deal-send-job.options';
import { DealCreateService } from './deal-create.service';
import { DealSendLatestService } from './deal-send-latest.service';
import {
    DealSendWriteResult,
    DealSendWriterService,
} from './deal-send-writer.service';

/** Запись досталась более позднему сохранению. */
const SUPERSEDED: DealSendWriteResult = {
    fields: 0,
    rows: null,
    superseded: true,
};

/**
 * Фоновое создание сделки: сделка без дубля, сборка конструктора под ней,
 * затем поля и строки. Повтор задания продолжает с того места, где оборвалось:
 * номер созданной сделки лежит в самом задании.
 */
@Injectable()
export class DealCreateJobService {
    private readonly logger = new Logger(DealCreateJobService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly creator: DealCreateService,
        private readonly latest: DealSendLatestService,
        private readonly innerDeals: InnerDealService,
    ) {}

    async run(job: Job<DealCreateJobDto>): Promise<DealSendWriteResult> {
        const { domain, fields, productRows } = job.data;
        const { bitrix } = await this.pbx.init(domain);
        const dealId = job.data.dealId ?? (await this.createDeal(job, bitrix));
        const write: DealSendJobDto = { domain, dealId, fields, productRows };
        return (await this.isSuperseded(job, write))
            ? SUPERSEDED
            : await new DealSendWriterService(bitrix).write(write);
    }

    /** Сделка задания: фронт узнает её номер, как только он ляжет в задание. */
    private async createDeal(
        job: Job<DealCreateJobDto>,
        bitrix: BitrixService,
    ): Promise<number> {
        const { domain, requestKey, createFields } = job.data;
        const operationId = String(job.id);
        const { dealId } = await this.creator.create({
            bitrix,
            domain,
            requestKey,
            owner: operationId,
            fields: createFields,
        });
        if (!(await this.isPressedAgain(job))) {
            await this.saveBuild(job.data, dealId);
            // до номера в статусе: сохранение, которое пришлёт фронт, будет позже
            await this.latest.mark(
                dealSendLatestKey({ domain, dealId }),
                operationId,
            );
        }
        await job.update({ ...job.data, dealId, snapshot: null });
        return dealId;
    }

    /** Поля и сборку запишет более позднее нажатие или сохранение. */
    private async isSuperseded(
        job: Job<DealCreateJobDto>,
        write: DealSendJobDto,
    ): Promise<boolean> {
        return (
            (await this.isPressedAgain(job)) ||
            (await this.latest.isSuperseded(
                dealSendLatestKey(write),
                String(job.id),
            ))
        );
    }

    /** «Создать сделку» нажали ещё раз тем же ключом. */
    private isPressedAgain(job: Job<DealCreateJobDto>): Promise<boolean> {
        const { domain, requestKey } = job.data;
        return this.latest.isSuperseded(
            dealCreateLatestKey(domain, requestKey),
            String(job.id),
        );
    }

    /**
     * Сборка под новой сделкой. Сбой базы создание не отменяет: открытая
     * вкладка сохранит сборку ещё раз сама.
     */
    private async saveBuild(
        { domain, snapshot }: DealCreateJobDto,
        dealId: number,
    ): Promise<void> {
        if (!snapshot) return;
        try {
            await this.innerDeals.upsertSnapshot({
                ...snapshot,
                domain,
                dealId,
            });
        } catch (error) {
            this.logger.warn(
                `${domain} сделка ${dealId}: сборка не сохранена — ${describeDealSendError(error)}`,
            );
        }
    }
}
