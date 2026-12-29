import {
    BadGatewayException,
    Injectable,
    Logger,
    UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import {
    DealSendDto,
    DealSendTargetDto,
    DealSendResponseDto,
    DealSendWarning,
} from '../dto/deal-send.dto';
import { DealSendJobDto } from '../dto/deal-send-job.dto';
import {
    DEAL_SEND_JOB_OPTIONS,
    dealSendLatestKey,
    describeDealSendError,
} from '../lib/deal-send-job.options';
import { DealCreateService } from '../services/deal-create.service';
import { DealSendLatestService } from '../services/deal-send-latest.service';
import {
    DealSendPlanService,
    DealSendPortal,
} from '../services/deal-send-plan.service';

/**
 * Отправка сделки из конструктора.
 *
 * Разделение как в легаси: сделка создаётся синхронно (фронту нужен её id,
 * чтобы сохранить слепок и увести менеджера в карточку), а запись полей и
 * товарных строк уходит в свою очередь `konstructor-deal-send`. Фронт
 * опрашивает статус задания по operationId ограниченное время.
 *
 * Новый фронт создаёт сделку фоном (`DealCreateBackgroundUseCase`): здесь
 * создание остаётся для вкладок, открытых до обновления.
 */
@Injectable()
export class DealSendUseCase {
    private readonly logger = new Logger(DealSendUseCase.name);

    constructor(
        private readonly plan: DealSendPlanService,
        private readonly creator: DealCreateService,
        private readonly latest: DealSendLatestService,
        private readonly dispatcher: QueueDispatcherService,
    ) {}

    async execute(dto: DealSendDto): Promise<DealSendResponseDto> {
        const portal = await this.plan.open(dto);
        if (dto.target?.kind === 'smart') {
            return this.executeSmart(dto, portal);
        }
        const { fields, productRows, skipped } = this.plan.planDeal(
            dto,
            portal,
        );

        const warnings: DealSendWarning[] = [];
        let dealId = dto.dealId ?? null;
        let created = false;
        let replayed = false;

        if (!dealId) {
            const creation = this.plan.planCreation(dto, portal, fields);
            warnings.push(...creation.warnings);
            ({ dealId, replayed } = await this.creator.create({
                bitrix: portal.bitrix,
                domain: dto.domain,
                requestKey: dto.requestKey ?? randomUUID(),
                owner: randomUUID(),
                fields: creation.values,
            }));
            if (replayed) warnings.push('replayed');
            created = true;
        }

        const job: DealSendJobDto = {
            domain: dto.domain,
            dealId,
            fields,
            productRows,
        };
        const operationId = await this.enqueue(job, warnings);

        this.logger.log(
            `${dto.domain} сделка ${dealId}${created ? (replayed ? ' (повтор создания)' : ' создана') : ''}: полей ${Object.keys(job.fields).length}, строк ${job.productRows?.length ?? '—'}, operationId ${operationId ?? '—'}, сборка фронта ${dto.clientBuild ?? '—'}`,
        );

        return {
            dealId,
            created,
            skipped,
            smartId: null,
            operationId,
            warnings,
        };
    }

    /**
     * Поставить запись в очередь; null — писать нечего или поставить не
     * удалось. Во втором случае — предупреждение write_not_queued, и фронт
     * пишет через легаси: сделка к этому моменту уже может быть создана, и
     * ошибка ответа лишила бы фронт её id.
     */
    private async enqueue(
        job: DealSendJobDto,
        warnings: DealSendWarning[],
    ): Promise<string | null> {
        if (!Object.keys(job.fields).length && !job.productRows) {
            return null;
        }
        const operationId = randomUUID();
        try {
            await this.latest.mark(dealSendLatestKey(job), operationId);
            await this.dispatcher.dispatch(
                QueueNames.KONSTRUCTOR_DEAL_SEND,
                JobNames.KONSTRUCTOR_DEAL_SEND,
                job,
                operationId,
                DEAL_SEND_JOB_OPTIONS,
            );
            return operationId;
        } catch (error) {
            warnings.push('write_not_queued');
            this.logger.error(
                `${job.domain} сделка ${job.dealId}: запись не поставлена в очередь — ${describeDealSendError(error)}`,
                { telegram: true },
            );
            return null;
        }
    }

    /**
     * Сервисный отдел, «предложение на будущий период»: поля и строки идут в
     * элемент смарта (service_offer), привязанный к сделке. Элемента нет —
     * создаём (title, parentId2 = сделка, компания, ответственный).
     *
     * Ошибки — 422, а не 400: глобальный фильтр превращает любой
     * BadRequest в безликое «Validation failed».
     */
    private async executeSmart(
        dto: DealSendDto,
        portal: DealSendPortal,
    ): Promise<DealSendResponseDto> {
        const { bitrix, portalModel, resolver, sourceFields } = portal;
        const target = dto.target as DealSendTargetDto;
        const smartType = target.smartType ?? 'service_offer';
        const smart = portalModel.getSmartByType(smartType as never);
        if (!smart?.entityTypeId) {
            throw new UnprocessableEntityException(
                `На портале ${dto.domain} не установлен смарт "${smartType}"`,
            );
        }
        if (!dto.dealId) {
            throw new UnprocessableEntityException(
                'Элемент смарта привязывается к сделке — сначала сохраните сделку',
            );
        }
        const entityTypeId = Number(smart.entityTypeId);
        let smartId = target.smartId ?? null;
        if (!smartId) {
            const created = (await bitrix.item.add(String(entityTypeId), {
                title: target.title || smart.title || smart.name,
                parentId2: dto.dealId,
                ...(dto.companyId ? { companyId: dto.companyId } : {}),
                ...(dto.userId ? { assignedById: dto.userId } : {}),
            })) as {
                result?: { item?: { id?: number } };
                item?: { id?: number };
            } | null;
            smartId =
                Number(created?.result?.item?.id ?? created?.item?.id) || null;
            if (!smartId) {
                throw new BadGatewayException(
                    `Bitrix не создал элемент смарта "${smartType}" на портале ${dto.domain}`,
                );
            }
        }
        const { fields: smartFields, skipped } = resolver.resolveSmartFields(
            sourceFields,
            smart,
        );
        if (skipped.length) {
            this.logger.warn(
                `${dto.domain}: не записаны поля смарта — ${skipped.map(item => `«${item.title}» ${item.code} (${item.reason})`).join(', ')}`,
            );
        }
        const job: DealSendJobDto = {
            domain: dto.domain,
            dealId: dto.dealId,
            fields: {
                ...(target.title ? { title: target.title } : {}),
                ...smartFields,
            } as DealSendJobDto['fields'],
            productRows: this.plan.planRows(dto, portal),
            target: {
                kind: 'smart',
                entityTypeId,
                smartId,
                ownerType: smartOwnerType(smart.crm, entityTypeId),
            },
        };
        const warnings: DealSendWarning[] = [];
        const operationId = await this.enqueue(job, warnings);
        return {
            dealId: dto.dealId,
            created: false,
            skipped,
            smartId,
            operationId,
            warnings,
        };
    }
}

/**
 * ownerType товарных строк динамического типа: `T{hex(entityTypeId)}`; в
 * портальной схеме он лежит в smarts.crm с хвостовым подчёркиванием.
 */
export const smartOwnerType = (
    crm: string | null | undefined,
    entityTypeId: number,
): string => (crm ? crm.replace(/_$/, '') : `T${entityTypeId.toString(16)}`);
