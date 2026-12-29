import { Logger } from '@nestjs/common';
import { BitrixService, IBxRpaStage } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    RPA_PRESENTATION_APPROVED_STAGE_CODE,
    RPA_PRESENTATION_CODE,
    RPA_PRESENTATION_FIELD,
    RPA_PRESENTATION_REJECTED_STAGE_CODE,
} from '../lib/rpa-presentation-fields.const';

/** Заявка РПА, которая ещё ждёт согласования. */
export interface OpenTmcRequest {
    id: number;
    /** Комментарии ТМЦ, уже лежащие в заявке. */
    comments: string[];
}

const CLOSED_STAGE_CODES: readonly string[] = [
    RPA_PRESENTATION_APPROVED_STAGE_CODE,
    RPA_PRESENTATION_REJECTED_STAGE_CODE,
];

/**
 * Ждущая заявка ТМЦ в РПА по сделке ТМЦ. Повторный план презентации по той
 * же сделке меняет её, а не заводит вторую: руководитель видел две заявки на
 * одного клиента и согласовывал обе.
 *
 * Прочитать не удалось — `null`: заявка создастся новой, отчёт сотрудника
 * из-за этого чтения не падает. Не @Injectable — bitrix привязан к домену.
 */
export class TmcOpenRequestLookup {
    private readonly logger = new Logger(TmcOpenRequestLookup.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    async find(tmcDealId: number): Promise<OpenTmcRequest | null> {
        const rpa = this.portal.getRpaByCode(RPA_PRESENTATION_CODE);
        const dealField = this.fieldOf(RPA_PRESENTATION_FIELD.tmcDeal);
        if (!rpa || !dealField || tmcDealId <= 0) return null;
        const typeId = Number(rpa.bitrixId);
        try {
            const items =
                (
                    await this.bitrix.rpaItem.list({
                        typeId,
                        filter: { [dealField]: tmcDealId },
                        order: { id: 'DESC' },
                    })
                )?.result?.items ?? [];
            if (!items.length) return null;
            const closed = await this.closedStageIds(typeId);
            const open = items.find(
                item => !closed.has(Number(item.stageId)),
            ) as Record<string, unknown> | undefined;
            if (!open) return null;
            const commentKey = this.fieldOf(RPA_PRESENTATION_FIELD.tmcComment);
            const comments = commentKey ? open[commentKey] : null;
            return {
                id: Number(open.id),
                comments: Array.isArray(comments) ? comments.map(String) : [],
            };
        } catch (error) {
            this.logger.warn(
                `заявка РПА по сделке ТМЦ ${tmcDealId} не прочитана — создаём новую (${(error as Error).message})`,
            );
            return null;
        }
    }

    private async closedStageIds(typeId: number): Promise<Set<number>> {
        const response = (await this.bitrix.rpaStage.listForType(typeId)) as {
            result?: { stages?: IBxRpaStage[] };
        } | null;
        const stages = response?.result?.stages ?? [];
        // Без списка стадий «ждёт» от «закрыта» не отличить: принять
        // согласованную заявку за ждущую — потерять новую.
        if (!stages.length) throw new Error('стадии РПА не получены');
        return new Set(
            stages
                .filter(stage => CLOSED_STAGE_CODES.includes(stage.code))
                .map(stage => Number(stage.id)),
        );
    }

    private fieldOf(
        code: (typeof RPA_PRESENTATION_FIELD)[keyof typeof RPA_PRESENTATION_FIELD],
    ): string | undefined {
        return (
            this.portal.getRpaFieldBitrixIdByCode(
                RPA_PRESENTATION_CODE,
                code,
            ) || undefined
        );
    }
}
