import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    PresentationSmartInfo,
    PresentationSmartStageCode,
} from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { hasCrmLink } from '@lib/portal-lib/pbx/const-smart-registry';
import { IBatchGroupBuffer } from '../../../shared/batch/batch-group-buffer.interface';
import { dealLinkKey } from '../../../cold-hook-v2/lib/deal-link-fields';
import { presUfKey } from '../../../presentation-flow/services/pres-element-fields.builder';
import { presStageId } from '../../../presentation-flow/services/pres-stage.resolver';

type BxRow = Record<string, unknown>;

/** Стадии элемента смарта, в которых презентация ещё впереди. */
const PLANNED_STAGE_CODES: readonly PresentationSmartStageCode[] = [
    'pres_plan',
    'pres_pending',
];

/** Что передать: сделки «ОП Презентации» и элементы смарта «Презентации». */
export interface TransferPresentationsPlan {
    /** Открытые сделки презентаций: из скоупа и найденные по основной. */
    dealIds: number[];
    /** Элементы смарта в «Запланирована» / «Перенос». */
    elementIds: number[];
    warnings: string[];
}

/**
 * Запланированные презентации клиента при передаче работы ПЕРЕХОДЯТ новому
 * ответственному вместе со сделкой и элементом смарта, а не закрываются в
 * «Отказ после презентации»: презентация ещё впереди, её проведёт новый
 * менеджер (решение владельца 03.12.2026; garantservisvoronezh, 27003 —
 * передача закрыла запланированную 130763 в отказ, смарт остался «Запланирована»).
 *
 * Сделки презентаций без компании в скоуп передачи не попадают (скоуп —
 * сделки компании и явные id), поэтому дочитываются по ссылке на основную.
 *
 * НЕ @Injectable: new TransferPresentationsService(bitrix, portal, info).
 */
export class TransferPresentationsService {
    private readonly logger = new Logger(TransferPresentationsService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly info: PresentationSmartInfo | null,
    ) {}

    /**
     * Чтение — до первой записи передачи, обычными вызовами (карта batch
     * в этот момент пуста). Сбой чтения передачу не валит: презентации
     * остаются как были, причина — в предупреждениях.
     */
    async collect(input: {
        baseDealIds: number[];
        companyId: number | null;
        /** Открытые сделки презентаций, уже найденные скоупом. */
        scopeDealIds: number[];
    }): Promise<TransferPresentationsPlan> {
        const warnings: string[] = [];
        const linked = await this.readSafely(
            'сделки презентаций по основной',
            () => this.linkedOpenDeals(input.baseDealIds),
            warnings,
        );
        const dealIds = [...new Set([...input.scopeDealIds, ...linked])];
        const elementIds = await this.readSafely(
            'элементы смарта «Презентации»',
            () =>
                this.plannedElements({
                    baseDealIds: input.baseDealIds,
                    presDealIds: dealIds,
                    companyId: input.companyId,
                }),
            warnings,
        );
        return { dealIds, elementIds, warnings };
    }

    /** Команды передачи — в буфер; группу закрывает вызывающий. */
    queue(
        buffer: IBatchGroupBuffer,
        plan: TransferPresentationsPlan,
        newResponsibleId: number,
    ): void {
        for (const dealId of plan.dealIds) {
            buffer.queue(() =>
                this.bitrix.batch.deal.update(`tw_pres_${dealId}`, dealId, {
                    ASSIGNED_BY_ID: String(newResponsibleId),
                } as never),
            );
        }
        const entityTypeId = this.info?.entityTypeId;
        if (!entityTypeId) return;
        for (const elementId of plan.elementIds) {
            buffer.queue(() =>
                this.bitrix.batch.item.update(
                    `tw_pres_el_${elementId}`,
                    elementId,
                    String(entityTypeId) as never,
                    { assignedById: newResponsibleId } as never,
                ),
            );
        }
    }

    private async linkedOpenDeals(baseDealIds: number[]): Promise<number[]> {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_presentation,
        );
        if (!category || !baseDealIds.length) return [];
        const rows = (await this.bitrix.deal.all(
            {
                CATEGORY_ID: String(category.bitrixId),
                CLOSED: 'N',
                [dealLinkKey(this.portal, 'to_base_sales')]:
                    baseDealIds.flatMap(id => [String(id), `D_${id}`]),
            } as never,
            ['ID'],
        )) as BxRow[] | undefined;
        return this.idsOf(rows ?? [], 'ID');
    }

    private async plannedElements(input: {
        baseDealIds: number[];
        presDealIds: number[];
        companyId: number | null;
    }): Promise<number[]> {
        const info = this.info;
        if (!info) return [];
        const stages = PLANNED_STAGE_CODES.map(code =>
            presStageId(info, code),
        ).filter((stageId): stageId is string => Boolean(stageId));
        if (!stages.length) return [];
        const baseKey = presUfKey(info, 'PRES_BASE_DEAL');
        const dealKey = presUfKey(info, 'PRES_DEAL');
        const companyKey = presUfKey(info, 'PRES_COMPANY');
        const select = ['id', baseKey, dealKey, companyKey].filter(
            (key): key is string => Boolean(key),
        );
        const rows = (await this.bitrix.item.listAll(
            String(info.entityTypeId),
            { stageId: stages } as never,
            select,
        )) as unknown as BxRow[];
        const linked = rows.filter(
            row =>
                input.baseDealIds.some(
                    id => !!baseKey && hasCrmLink(row[baseKey], 'D', id),
                ) ||
                input.presDealIds.some(
                    id => !!dealKey && hasCrmLink(row[dealKey], 'D', id),
                ) ||
                (!!input.companyId &&
                    !!companyKey &&
                    hasCrmLink(row[companyKey], 'CO', input.companyId)),
        );
        return this.idsOf(linked, 'id');
    }

    private async readSafely(
        what: string,
        read: () => Promise<number[]>,
        warnings: string[],
    ): Promise<number[]> {
        try {
            return await read();
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(`transfer-work: ${what} не прочитаны: ${message}`);
            warnings.push(
                `Презентации: ${what} не прочитаны — остались у прежнего ответственного (${message})`,
            );
            return [];
        }
    }

    private idsOf(rows: BxRow[], key: string): number[] {
        return rows
            .map(row => Number(row[key]))
            .filter(id => Number.isInteger(id) && id > 0);
    }
}
