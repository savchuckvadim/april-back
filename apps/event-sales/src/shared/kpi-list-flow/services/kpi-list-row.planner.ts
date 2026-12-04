import { IBXListItemFields } from '@/modules/bitrix/domain/list-item/interface/bx-list-item.interface';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { KpiEventItemModel } from '../models/kpi-event-item.model';
import { KpiEventPayload } from '../type/kpi-event-payload.type';
import {
    collectSalesKpiLists,
    eventTypeItemInstalled,
    eventTypeItemMissingText,
    payloadForList,
} from '../lib/kpi-sales-lists';
import { kpiOperationElementCode } from '../lib/kpi-operation-code';

/** Сценарий строки без имени — код всё равно обязан быть детерминированным. */
const NO_SCENARIO = 'event';

/** Строка списка, которую записал бы отчёт: список, код и готовые поля. */
export interface KpiListRowPlan {
    list: IPBXList;
    listType: string;
    /** Код элемента (ELEMENT_CODE) — детерминированный. */
    code: string;
    /** Payload для этого списка (у истории — свои item'ы). */
    payload: KpiEventPayload;
    fields: IBXListItemFields;
}

export interface KpiListRowsPlan {
    rows: KpiListRowPlan[];
    /** Пропущенные строки словами (нет варианта типа события в списке). */
    warnings: string[];
}

/**
 * Строки «ОП KPI» и «ОП История» по payload'ам отчёта — без обращения к
 * Битриксу: те же списки, поля и пропуски, что у KpiListFlowService, но с
 * детерминированными кодами от операции. Обычная строка получает код
 * `{list}_{entity}_{op8}_{scenario}`, финал и уникальные — свой код дедупа
 * (в истории его нет у уникальных — как в KpiListFlowService.flowDedup).
 *
 * Нужен там, где отчёт пишется ПОВТОРНО: «Дослать KPI» и проверка перед
 * повтором — по коду видно, какие строки уже записаны.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим PortalModel.
 */
export class KpiListRowPlanner {
    constructor(private readonly portal: PortalModel) {}

    rows(
        payloads: readonly KpiEventPayload[],
        entityId: string | number,
        operationId: string,
    ): KpiListRowsPlan {
        const lists = collectSalesKpiLists(this.portal);
        const plan: KpiListRowsPlan = { rows: [], warnings: [] };
        if (!lists.length) {
            plan.warnings.push('Списки «ОП KPI» и «ОП История» не настроены');
            return plan;
        }
        for (const payload of payloads) {
            const dedup = payload.dedup;
            for (const list of lists) {
                if (dedup && dedup.scope === 'kpi' && list.type !== 'kpi') {
                    continue;
                }
                if (
                    dedup?.requireEventTypeItem &&
                    !eventTypeItemInstalled(list, payload)
                ) {
                    plan.warnings.push(eventTypeItemMissingText(list, payload));
                    continue;
                }
                const forList = payloadForList(payload, list);
                plan.rows.push({
                    list,
                    listType: String(list.type),
                    code: dedup
                        ? dedup.key
                        : kpiOperationElementCode(
                              String(list.type),
                              entityId,
                              operationId,
                              payload.scenario ?? NO_SCENARIO,
                          ),
                    payload: forList,
                    fields: new KpiEventItemModel(list, forList).toFields(),
                });
            }
        }
        return plan;
    }
}
