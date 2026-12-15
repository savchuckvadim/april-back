/**
 * Основной батч KPI-отчёта: команда lists.element.get на «сотрудник ×
 * действие» (счётчик — result_total). Вынесено из `ReportKpiUseCase`.
 */
import type { BitrixBaseApi } from '@/modules/bitrix';
import type { BXUserDto } from '../dto/kpi-report-request.dto';
import type { Filter } from '../../shared/dto/kpi.dto';
import {
    LISTS_ELEMENT_GET_METHOD,
    LISTS_IBLOCK_TYPE_ID,
} from '../../shared/constants/lists.const';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import type { KpiListReportFields } from './report-actions.util';
import {
    reportActionFilter,
    type ReportBatchFields,
} from './report-main-filter.util';

/** Ключ команды основного батча: сотрудник × действие. */
export const reportCmdKey = (userId: string | number, code: string): string =>
    `user_${userId}_action_${code}`;

/** Поля фильтра батча: список и ключи полей записи. */
export function reportBatchFields(
    listId: string,
    found: KpiListReportFields,
): ReportBatchFields {
    return {
        listId,
        actionId: found.actionId as string,
        actionTypeId: found.actionTypeId as string,
        eventResponsibleId: found.eventResponsibleId as string,
        dateFieldForHookFrom: found.dateFieldForHookFrom as string,
        dateFieldForHookTo: found.dateFieldForHookTo as string,
    };
}

/**
 * Генерирует батч-команды и возвращает СПИСОК ОЖИДАЕМЫХ cmdKey —
 * единственный источник истины для контроля полноты результата и
 * фиксированной кардинальности отчёта. Команда — на каждое запрошенное
 * действие (`reportedActions`): группа «Звонок» одной командой со всеми
 * её типами, остальные (и отдельные колонки звонка по решению) — своим
 * типом. Команды копятся в ТОМ ЖЕ инстансе api, что потом шлёт батч.
 */
export function addReportBatchCommands(
    api: Pick<BitrixBaseApi, 'addCmdBatch'>,
    departament: readonly BXUserDto[],
    actions: readonly Filter[],
    reported: readonly Filter[],
    fields: ReportBatchFields,
    period: NormalizedReportPeriod,
): string[] {
    const expectedKeys: string[] = [];
    for (const user of departament) {
        for (const action of reported) {
            const cmdKey = reportCmdKey(user.ID, action.code);
            api.addCmdBatch(cmdKey, LISTS_ELEMENT_GET_METHOD, {
                IBLOCK_TYPE_ID: LISTS_IBLOCK_TYPE_ID,
                IBLOCK_ID: fields.listId,
                filter: reportActionFilter(
                    user,
                    action,
                    actions,
                    fields,
                    period,
                ),
                select: ['ID'],
            });
            expectedKeys.push(cmdKey);
        }
    }
    return expectedKeys;
}
