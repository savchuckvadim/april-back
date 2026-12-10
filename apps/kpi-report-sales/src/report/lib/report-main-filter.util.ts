import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { FieldItem, Filter } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    isCallEventType,
    isDecisionCallInnerCode,
} from '../services/action.service';

/** Ключи фильтра списка KPI основной команды отчёта. */
export interface ReportBatchFields {
    listId: string;
    actionId: string;
    actionTypeId: string;
    eventResponsibleId: string;
    dateFieldForHookFrom: string;
    dateFieldForHookTo: string;
}

/**
 * Фильтр по типу события команды: для группы «Звонок» — все её типы на
 * портале (холодный, входящий, звонок, в работе, в деньгах) одним
 * IN-списком, иначе часть записей выпадала бы из отчёта; для остальных (и
 * отдельных колонок звонка по решению) — свой тип.
 */
export function actionTypeFilter(
    action: Filter,
    actions: readonly Filter[],
): FieldItem['bitrixId'] | FieldItem['bitrixId'][] {
    if (
        !isCallEventType(String(action.actionTypeItem.code)) ||
        isDecisionCallInnerCode(action.innerCode)
    ) {
        return action.actionTypeItem.bitrixId;
    }
    return actions
        .filter(entry => entry.innerCode === action.innerCode)
        .map(entry => entry.actionTypeItem.bitrixId);
}

/**
 * Фильтр записей «сотрудник × действие × тип(ы) × период» — один для
 * счётчика `result_total` основной команды и для выборки записей
 * подколонок (их число обязано совпадать с базовой колонкой).
 */
export function reportActionFilter(
    user: Pick<BXUserDto, 'ID'>,
    action: Filter,
    actions: readonly Filter[],
    fields: ReportBatchFields,
    period: Pick<NormalizedReportPeriod, 'bitrixFrom' | 'bitrixTo'>,
): Record<string, unknown> {
    return {
        [fields.eventResponsibleId]: user.ID,
        [fields.actionId]: action.actionItem.bitrixId,
        [fields.actionTypeId]: actionTypeFilter(action, actions),
        [fields.dateFieldForHookFrom]: period.bitrixFrom,
        [fields.dateFieldForHookTo]: period.bitrixTo,
    };
}
