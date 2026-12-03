import { Logger } from '@nestjs/common';
import { toMultiFieldEntryText } from '@lib/bitrix/consts/batch.consts';
import { hasCrmLink } from '@lib/portal-lib/pbx/const-smart-registry';
import { PresentationSmartStageCode } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { dealLinkKey } from '../../cold-hook-v2/lib/deal-link-fields';
import {
    composeStageId,
    getPresentationTargetStageCode,
    PresentationEventAction,
} from '../../event-report/services/deal/deal-target-stage.calculator';
import { EVENT_REPORT_ACTION } from '../../event-report/types/event-report.event-codes';
import {
    PRES_COMMENTS_LIMIT,
    PresentationFlowResult,
} from '../constants/presentation-flow.const';
import {
    PRESENTATION_OUTCOME,
    presentationResultCode,
} from '../lib/presentation-outcome';
import {
    BxRow,
    PresentationFlowRun,
} from '../types/presentation-flow-run.type';
import {
    PresElementFieldsBuilder,
    presUfKey,
} from './pres-element-fields.builder';
import { presStageId } from './pres-stage.resolver';

/**
 * Стадии элемента смарта, которые закрывает отказ: «Запланирована» и
 * «Перенос». Заявки ТМЦ («Заявка», «На согласовании») не трогаем — их ведёт
 * поток ТМЦ, и решение по заявке принимает руководитель.
 */
const CLOSABLE_SMART_STAGES = [
    'pres_plan',
    'pres_pending',
] as const satisfies readonly PresentationSmartStageCode[];

/**
 * Те же две стадии у сделки «ОП Презентации» — через действия, которыми
 * сделка в них приходит (план и перенос), чтобы не писать коды стадий
 * строкой (ai/rules/pbx-typing.md).
 */
const CLOSABLE_DEAL_ACTIONS = [
    EVENT_REPORT_ACTION.plan,
    EVENT_REPORT_ACTION.expired,
] as const satisfies readonly PresentationEventAction[];

/** Запись в ленту элемента: почему он закрыт без отчёта по нему. */
const CLOSE_ENTRY = 'Отказ по клиенту: презентация не состоялась';

/**
 * Отказ по клиенту доводит до «Презентация не состоялась» ВСЕ его ещё
 * открытые презентации этой основной сделки: сделки «ОП Презентации» и
 * элементы смарта «Презентации» — одинаково, зеркально.
 *
 * Зачем: отказ ставят и кнопкой «Отказ» в шапке (отчёт без задачи), и по
 * задаче-звонку — основной flow в обоих случаях не знает о презентации, и
 * она висела «Запланирована»/«Перенос» у клиента, работа с которым
 * закончена (garantservisvoronezh, 02.12.2026).
 *
 * Работает ПОСЛЕ основного отчёта (последний джоб сайд-очереди): то, что
 * отчёт уже закрыл своим исходом, к этому моменту не открыто и не трогается.
 *
 * НЕ @Injectable: Битрикс и портал приходят в прогоне конкретного домена.
 */
export class ClientPresentationsCloser {
    private readonly logger = new Logger(ClientPresentationsCloser.name);

    async close(run: PresentationFlowRun): Promise<PresentationFlowResult> {
        const baseDealId = run.job.baseDealId;
        if (!baseDealId) return { action: 'skipped', elementId: null };

        const dealIds = await this.closeDeals(run, baseDealId);
        const elementIds = await this.closeElements(run, baseDealId);
        if (!dealIds.length && !elementIds.length) {
            return { action: 'skipped', elementId: null };
        }
        this.logger.log(
            `[presentation-flow] ${run.job.domain}: отказ по основной ` +
                `${baseDealId} — «не состоялась»: сделки презентаций ` +
                `[${dealIds.join(', ')}], элементы смарта [${elementIds.join(', ')}]`,
        );
        return { action: 'closed', elementId: elementIds[0] ?? null };
    }

    /** Открытые сделки «ОП Презентации», привязанные к основной. */
    private async closeDeals(
        run: PresentationFlowRun,
        baseDealId: number,
    ): Promise<number[]> {
        const category = run.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_presentation,
        );
        if (!category) return [];
        const stageFor = (eventAction: PresentationEventAction) =>
            getPresentationTargetStageCode({
                category,
                eventAction,
                isResult: false,
            });
        const target = stageFor(EVENT_REPORT_ACTION.noresult);
        const openStages = CLOSABLE_DEAL_ACTIONS.map(stageFor)
            .filter((stage): stage is string => !!stage)
            .map(stage => composeStageId(category.bitrixId, stage));
        if (!target || !openStages.length) return [];

        // Ссылка на основную бывает и голым id, и «D_id» (поле-привязка).
        const deals = await run.bitrix.deal.all(
            {
                CATEGORY_ID: String(category.bitrixId),
                STAGE_ID: openStages,
                [dealLinkKey(run.portal, 'to_base_sales')]: [
                    String(baseDealId),
                    `D_${baseDealId}`,
                ],
            } as never,
            ['ID'],
        );
        const stageId = composeStageId(category.bitrixId, target);
        const closed: number[] = [];
        for (const deal of deals) {
            const id = Number(deal.ID);
            if (!id) continue;
            await run.bitrix.deal.update(id, { STAGE_ID: stageId });
            closed.push(id);
        }
        return closed;
    }

    /** Открытые элементы смарта, привязанные к основной. */
    private async closeElements(
        run: PresentationFlowRun,
        baseDealId: number,
    ): Promise<number[]> {
        const { info, bitrix, now } = run;
        const target = presStageId(info, 'pres_noresult');
        const openStages = CLOSABLE_SMART_STAGES.map(code =>
            presStageId(info, code),
        ).filter((stageId): stageId is string => !!stageId);
        const baseKey = presUfKey(info, 'PRES_BASE_DEAL');
        if (!target || !openStages.length || !baseKey) return [];

        const fields_ = new PresElementFieldsBuilder(run);
        const select = ['id', baseKey, fields_.ufKey('PRES_COMMENTS')].filter(
            (key): key is string => !!key,
        );
        // Тот же обход, что у поиска открытого элемента по клиенту:
        // пагинированно по открытым стадиям, связь проверяем сами.
        const rows = (await bitrix.item.listAll(
            String(info.entityTypeId),
            { stageId: openStages } as never,
            select,
        )) as unknown as BxRow[];
        const mine = rows.filter(row =>
            hasCrmLink(row[baseKey], 'D', baseDealId),
        );

        const closed: number[] = [];
        for (const row of mine) {
            const id = Number(row.id);
            if (!id) continue;
            const fields: BxRow = { stageId: target };
            fields_.setEnum(
                fields,
                'PRES_RESULT',
                presentationResultCode(PRESENTATION_OUTCOME.noresult, false),
            );
            fields_.setUf(
                fields,
                'PRES_COMMENTS',
                [
                    toMultiFieldEntryText(`${now} ${CLOSE_ENTRY}`),
                    ...fields_.previousComments(row),
                ].slice(0, PRES_COMMENTS_LIMIT),
            );
            await bitrix.item.update(
                id,
                String(info.entityTypeId) as never,
                fields as never,
            );
            closed.push(id);
        }
        return closed;
    }
}
