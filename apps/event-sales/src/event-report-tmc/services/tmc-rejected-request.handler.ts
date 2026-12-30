import { Logger } from '@nestjs/common';
import { IBXDeal } from '@/modules/bitrix';
import { EBXTaskStatus } from '@/modules/bitrix/domain/tasks/task';
import { crmCardUrl } from '@lib/bitrix/consts/timeline.consts';
import {
    PbxPresentationSmartService,
    PresentationSmartInfo,
} from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { PbxDealSalesTmcCategoryType } from '@lib/portal-lib/pbx-domain/portal-deal/sales/tmc/type/pbx-deal-sales-tmc.type';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { addWorkingMinutes } from '@lib/portal-working-hours';
import {
    addDealComment,
    pushLink,
} from '../../event-report/services/deal/deal-notice.util';
import { tmcManagerIdOf } from '../../event-report/services/deal/tmc-manager.util';
import {
    clipTaskTitle,
    clipText,
    TASK_COMMENT_MAX_LENGTH,
} from '../../event-report/services/task/event-task-title';
import {
    EVENT_REPORT_EVENT_TYPE,
    EVENT_REPORT_EVENT_TYPE_NAME,
} from '../../event-report/types/event-report.event-codes';
import { PresElementLookupService } from '../../presentation-flow/services/pres-element-lookup.service';
import { presStageId } from '../../presentation-flow/services/pres-stage.resolver';
import { rejectedMarkerKey } from '../constants/tmc-approval-cache.const';
import { TmcRequestRow, workingDayMinutes } from '../lib/tmc-waiting-request';
import { TmcOpenRequestLookup } from './tmc-open-request.lookup';
import { TmcWatchMarks, TmcWatchRun } from './tmc-watch.types';

type TmcStage = PbxDealSalesTmcCategoryType['stages'][number];

/** «Заявка в рассмотрении» и «Перенос» воронки ТМЦ. */
const STAGE_ON_APPROVAL: TmcStage['bitrixId'] = 'IN_PROGRESS';
const STAGE_POSTPONED: TmcStage['bitrixId'] = 'PENDING';

const REJECTED_TASK_NAME = 'Заявка на презентацию отклонена';

/**
 * Отклонённая заявка на презентацию (решение владельца 29.12.2026): сделка
 * ТМЦ — в «Перенос», элемент смарта — в «Заявка отклонена», сотруднику ТМЦ
 * — задача на звонок с причиной и уведомление. Раньше всё это оставалось
 * висеть: сотрудник ТМЦ об отказе не узнавал.
 *
 * Обработанной считается заявка, чья сделка ТМЦ уже ушла из «Заявка в
 * рассмотрении»: признак живёт на портале и переживает очистку Redis.
 * Поэтому сделку двигаем последней, а от второй задачи защищает метка.
 *
 * Не @Injectable — bitrix привязан к домену (правило CLAUDE.md).
 */
export class TmcRejectedRequestHandler {
    private readonly logger = new Logger(TmcRejectedRequestHandler.name);

    constructor(
        private readonly run: TmcWatchRun,
        private readonly marks: TmcWatchMarks,
        private readonly presentationSmart: PbxPresentationSmartService,
    ) {}

    /** true — заявка обработана (в холостом ходе — была бы обработана). */
    async handle(request: TmcRequestRow): Promise<boolean> {
        const { bitrix, portal, domain, options } = this.run;
        const dealId = request.tmcDealId;
        if (!dealId) return false;

        const deal = (await bitrix.deal.get(dealId))?.result as
            | IBXDeal
            | undefined;
        const category = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.tmc_base,
        );
        const stageOf = (bitrixId: TmcStage['bitrixId']): string | null =>
            category?.stages?.some(stage => stage.bitrixId === bitrixId)
                ? `C${category.bitrixId}:${bitrixId}`
                : null;
        const postponed = stageOf(STAGE_POSTPONED);
        if (!deal || !postponed) return false;
        if (deal.STAGE_ID !== stageOf(STAGE_ON_APPROVAL)) return false;
        // Сотрудник ТМЦ уже подал заявку заново — отклонение прошлой неважно.
        if (await new TmcOpenRequestLookup(bitrix, portal).find(dealId)) {
            return false;
        }

        const tmcId =
            tmcManagerIdOf(portal, deal, request.managerId) ?? request.tmcId;
        const label = `заявка РПА ${request.rpaItemId}: сделка ТМЦ ${dealId}, сотрудник ${tmcId || '-'}`;
        if (options.dryRun) {
            this.logger.log(
                `${domain}: [холостой ход] отклонена ${label} — сделка ушла бы в «Перенос»`,
            );
            return true;
        }

        const marker = rejectedMarkerKey(request.rpaItemId);
        if (tmcId && !(await this.marks.has(marker))) {
            await this.assignCall(request, deal, tmcId);
            await this.marks.put(marker);
            await this.notify(request, tmcId);
        }
        await this.rejectSmartElement(dealId);
        await bitrix.deal.update(dealId, { STAGE_ID: postponed });
        await addDealComment(bitrix, this.logger, dealId, [
            `${REJECTED_TASK_NAME}.`,
            this.reasonOf(request),
        ]);
        this.logger.log(`${domain}: отклонена ${label} — сделка в «Перенос»`);
        return true;
    }

    /**
     * Задача на звонок клиенту. Открытую задачу-презентацию по этой сделке
     * превращаем в звонок: презентации не будет, а две задачи на одного
     * клиента сотрудник ТМЦ закрывал бы порознь.
     */
    private async assignCall(
        request: TmcRequestRow,
        deal: IBXDeal,
        tmcId: number,
    ): Promise<void> {
        const { bitrix, portal, hours, tz, now } = this.run;
        const fields = {
            TITLE: clipTaskTitle({
                typeName:
                    EVENT_REPORT_EVENT_TYPE_NAME[EVENT_REPORT_EVENT_TYPE.warm],
                eventName: `${REJECTED_TASK_NAME}: ${deal.TITLE ?? ''}`,
                contactName: '',
            }),
            DEADLINE: BitrixDateTime.fromInstant(
                addWorkingMinutes(hours, now, workingDayMinutes(hours), tz),
                tz,
            ).toTaskDeadline(),
            UF_TASK_EVENT_COMMENT: clipText(
                this.reasonOf(request),
                TASK_COMMENT_MAX_LENGTH,
            ),
        };
        const open = await this.findPresentationTask(request.tmcDealId, tmcId);
        if (open) {
            await bitrix.task.update(open, fields);
            return;
        }
        await bitrix.task.add({
            ...fields,
            RESPONSIBLE_ID: tmcId,
            CREATED_BY: request.ownerId || request.movedBy || tmcId,
            GROUP_ID: portal.getSalesTaskGroupId(),
            UF_CRM_TASK: [
                `D_${request.tmcDealId}`,
                ...(request.companyId ? [`CO_${request.companyId}`] : []),
            ],
        });
    }

    private async findPresentationTask(
        dealId: number,
        tmcId: number,
    ): Promise<number | null> {
        const response = await this.run.bitrix.task.getList(
            {
                UF_CRM_TASK: `D_${dealId}`,
                RESPONSIBLE_ID: tmcId,
                '!STATUS': EBXTaskStatus.COMPLETED,
                '%TITLE':
                    EVENT_REPORT_EVENT_TYPE_NAME[
                        EVENT_REPORT_EVENT_TYPE.presentation
                    ],
            } as never,
            ['ID', 'TITLE'],
        );
        const rows = response?.result?.tasks ?? [];
        return Number(rows[0]?.id) || null;
    }

    /** Смарта, стадии или ждущего элемента нет — нечего закрывать. */
    private async rejectSmartElement(dealId: number): Promise<void> {
        const { bitrix, domain, warnings } = this.run;
        try {
            const info: PresentationSmartInfo | null =
                await this.presentationSmart.resolveInfo(domain);
            const stageId = info ? presStageId(info, 'pres_rejected') : null;
            if (!info || !stageId) return;
            const element = await new PresElementLookupService(
                bitrix,
            ).findOpenRequest(info, dealId);
            if (!element) return;
            await bitrix.item.update(
                Number(element.id),
                String(info.entityTypeId) as never,
                { stageId } as never,
            );
        } catch (error) {
            warnings.push(
                `элемент презентации по сделке ТМЦ ${dealId} не переведён в «Заявка отклонена»: ${(error as Error).message}`,
            );
        }
    }

    private async notify(request: TmcRequestRow, tmcId: number): Promise<void> {
        const { bitrix, domain, warnings } = this.run;
        const link = pushLink(
            crmCardUrl(domain, 'deal', request.tmcDealId),
            `#${request.tmcDealId}`,
        );
        try {
            await bitrix.imNotify.systemAdd({
                USER_ID: tmcId,
                MESSAGE: `${REJECTED_TASK_NAME}, сделка ${link}. ${this.reasonOf(request)}`,
                TAG: `TMC-REJECTED-${request.rpaItemId}`,
            });
        } catch (error) {
            warnings.push(
                `сотрудник ${tmcId} не уведомлён об отклонении заявки ${request.rpaItemId}: ${(error as Error).message}`,
            );
        }
    }

    private reasonOf(request: TmcRequestRow): string {
        return request.decisionComment
            ? `Причина: ${request.decisionComment}`
            : 'Причину в заявке не указали.';
    }
}
