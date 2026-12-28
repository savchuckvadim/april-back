import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bull';
import { BitrixService } from '@lib/bitrix';
import { runAsInteractive } from '@lib/core/call-context';
import { PBXService } from '@lib/pbx';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { InnerDealService } from '../../inner-deal/services/inner-deal.service';
import { DealCreateJobDto } from '../dto/deal-create-job.dto';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import {
    DEAL_CREATE_BITRIX_TIMEOUT_MS,
    dealCreateLatestKey,
    dealSendLatestKey,
    describeDealSendError,
} from '../lib/deal-send-job.options';
import { DealCreateCompanyService } from './deal-create-company.service';
import { DealCreateService } from './deal-create.service';
import { DealSendLatestService } from './deal-send-latest.service';
import {
    DealSendWriteResult,
    DealSendWriterService,
} from './deal-send-writer.service';
import { OpenCompanyDealService } from './open-company-deal.service';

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
        private readonly openDeals: OpenCompanyDealService,
        private readonly creator: DealCreateService,
        private readonly companies: DealCreateCompanyService,
        private readonly latest: DealSendLatestService,
        private readonly innerDeals: InnerDealService,
    ) {}

    async run(job: Job<DealCreateJobDto>): Promise<DealSendWriteResult> {
        const { domain, fields, productRows } = job.data;
        const { bitrix } = await this.pbx.init(domain);
        const dealId = job.data.dealId ?? (await this.openDeal(job, bitrix));
        const write: DealSendJobDto = { domain, dealId, fields, productRows };
        const isSuperseded = () => this.isSuperseded(job, write);
        if (await isSuperseded()) return SUPERSEDED;
        const result = await new DealSendWriterService(bitrix).write(
            write,
            isSuperseded,
        );
        await this.saveLateBuild(job, dealId);
        return result;
    }

    /** Сделка задания: фронт узнает её номер, как только он ляжет в задание. */
    private async openDeal(
        job: Job<DealCreateJobDto>,
        bitrix: BitrixService,
    ): Promise<number> {
        const { domain, requestKey, createFields } = job.data;
        const dealId = await this.createDeal(job, bitrix);
        await this.companies.release({
            domain,
            companyId: createFields.COMPANY_ID,
            requestKey,
        });
        // до номера в статусе: то, что сохранит открытая вкладка, должно быть позже
        const isBuildSaved =
            (await this.isPressedAgain(job)) ||
            (await this.placeBuild(job, dealId));
        await job.update({
            ...job.data,
            dealId,
            snapshot: isBuildSaved ? null : job.data.snapshot,
        });
        return dealId;
    }

    /** Битрикс создаёт сделку; ждём его дольше, чем обычную запись. */
    private createDeal(
        job: Job<DealCreateJobDto>,
        bitrix: BitrixService,
    ): Promise<number> {
        const { domain, requestKey, createFields, finalStageIds } = job.data;
        return runAsInteractive(
            JobNames.KONSTRUCTOR_DEAL_CREATE,
            async () => {
                await this.openDeals.assertNone(bitrix, {
                    companyId: createFields.COMPANY_ID,
                    categoryId: createFields.CATEGORY_ID,
                    finalStageIds,
                    requestKey,
                });
                const { dealId } = await this.creator.create({
                    bitrix,
                    domain,
                    requestKey,
                    owner: String(job.id),
                    fields: createFields,
                });
                return dealId;
            },
            { requestTimeoutMs: DEAL_CREATE_BITRIX_TIMEOUT_MS },
        );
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

    /** Место сборки среди сохранений сделки; false — база не ответила. */
    private async placeBuild(
        job: Job<DealCreateJobDto>,
        dealId: number,
    ): Promise<boolean> {
        const order = await this.latest.markUnlessLater(
            dealSendLatestKey({ domain: job.data.domain, dealId }),
            job,
        );
        if (order === 'outdated') return true;
        // сделку создало прошлое нажатие: его сборку это нажатие заменяет
        return this.saveBuild(job.data, dealId, order === 'next');
    }

    /**
     * Сборка под сделкой, у которой её ещё нет: сделку могли открыть из CRM и
     * собрать в ней заново. false — база не ответила.
     */
    private async saveBuild(
        { domain, snapshot }: DealCreateJobDto,
        dealId: number,
        isReplacing = false,
    ): Promise<boolean> {
        if (!snapshot) return true;
        try {
            const saved = isReplacing
                ? null
                : await this.innerDeals.findSnapshot(domain, dealId, null);
            if (!saved?.rows) {
                await this.innerDeals.upsertSnapshot({
                    ...snapshot,
                    domain,
                    dealId,
                });
            }
            return true;
        } catch (error) {
            this.logger.warn(
                `${domain} сделка ${dealId}: сборка не сохранена — ${describeDealSendError(error)}`,
            );
            return false;
        }
    }

    /**
     * Сборка не легла вместе со сделкой. Вкладку могли закрыть, и сохранить её
     * больше некому: задание не закончено, пока сборки нет.
     */
    private async saveLateBuild(
        job: Job<DealCreateJobDto>,
        dealId: number,
    ): Promise<void> {
        if (!job.data.snapshot) return;
        if (!(await this.saveBuild(job.data, dealId))) {
            throw new Error(
                `${job.data.domain} сделка ${dealId}: сборка конструктора не сохранена`,
            );
        }
        await job.update({ ...job.data, snapshot: null });
    }
}
