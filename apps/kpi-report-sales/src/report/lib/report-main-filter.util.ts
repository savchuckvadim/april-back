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
 * Команда считает ГРУППУ «Звонок» — все её типы на портале (холодный,
 * входящий, звонок, в работе, в деньгах), а не один тип. Отдельные колонки
 * звонка по решению считаются своим типом.
 */
export function isGroupedCallAction(action: Filter): boolean {
    return (
        isCallEventType(String(action.actionTypeItem.code)) &&
        !isDecisionCallInnerCode(action.innerCode)
    );
}

/**
 * Пункты типа события, которые считает команда действия: у группы
 * «Звонок» — все типы этой колонки (`innerCode`) среди действий портала,
 * иначе — свой тип. Общее для фильтра Битрикса (по bitrixId) и счёта из
 * хранилища показателей (по кодам).
 */
export function actionTypeItemsOf(
    action: Filter,
    actions: readonly Filter[],
): FieldItem[] {
    if (!isGroupedCallAction(action)) return [action.actionTypeItem];
    return actions
        .filter(entry => entry.innerCode === action.innerCode)
        .map(entry => entry.actionTypeItem);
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
    if (!isGroupedCallAction(action)) {
        return action.actionTypeItem.bitrixId;
    }
    return actionTypeItemsOf(action, actions).map(item => item.bitrixId);
}

/**
 * Фильтр записей «сотрудник × период» (по дате записи) — общая часть всех
 * выборок отчёта; колонки автоматических признаков берут его как есть
 * (любой тип и действие).
 */
export function reportUserPeriodFilter(
    user: Pick<BXUserDto, 'ID'>,
    fields: ReportBatchFields,
    period: Pick<NormalizedReportPeriod, 'bitrixFrom' | 'bitrixTo'>,
): Record<string, unknown> {
    return {
        [fields.eventResponsibleId]: user.ID,
        [fields.dateFieldForHookFrom]: period.bitrixFrom,
        [fields.dateFieldForHookTo]: period.bitrixTo,
    };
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
