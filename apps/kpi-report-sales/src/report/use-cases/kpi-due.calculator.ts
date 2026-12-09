import type { Logger } from '@nestjs/common';
import type { IFieldItem } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { FilterInnerCode } from '../../shared/dto/kpi.dto';
import type { NormalizedReportPeriod } from '../../shared/lib/date-util';
import {
    loadListElementsBatch,
    type ListElementsBatchApi,
    type ListElementsBatchQuery,
} from '../../shared/lib/list-elements-batch.util';
import {
    KPI_REPORT_DUE_BATCH_CONTEXT,
    KPI_REPORT_DUE_ROWS_CAP,
} from '../constants/report-queue.const';
import {
    countDueClients,
    dueTypeCodesById,
    fieldItemIds,
    REPORT_DUE_ACTION_CODES,
    type ReportDueColumn,
    type ReportDueFields,
} from '../lib/report-due.util';

/** userId → innerCode колонки «К исполнению» → число клиентов. */
export type KpiDueCounts = Map<string, Map<FilterInnerCode, number>>;

/** Ключи фильтра списка KPI для выборки «К исполнению». */
export interface KpiDueListKeys {
    listId: string;
    responsibleId: string;
    actionId: string;
    actionTypeId: string;
}

export interface KpiDueInput {
    domain: string;
    departament: readonly BXUserDto[];
    period: NormalizedReportPeriod;
    /** Колонки портала (`reportDueColumns`); пусто — считать нечего. */
    columns: readonly ReportDueColumn[];
    list: KpiDueListKeys;
    fields: ReportDueFields;
    /** Item'ы полей «действие» и «тип события» списка KPI. */
    actionItems: readonly IFieldItem[];
    typeItems: readonly IFieldItem[];
}

const dueQueryKey = (userId: string | number): string => `due_user_${userId}`;

/**
 * Расчёт «К исполнению»: записи списка KPI с действием «план»/«перенос» и
 * датой следующей коммуникации внутри периода (`>=` начало, `<` конец, как
 * у остальных фильтров отчёта), без условий по дате события. Элементы
 * читаются выборкой (тип и привязки к CRM), а не `result_total`: считаются
 * уникальные клиенты, не записи.
 *
 * Один батч на отдел (первые страницы всех сотрудников), второй — хвосты
 * тех, у кого записей больше страницы; команды копятся на том же инстансе
 * api, поэтому вызывать только после отправки основного батча отчёта.
 * НЕ Injectable: создаётся use-case'ом на расчёт.
 */
export class KpiDueCalculator {
    constructor(
        private readonly api: ListElementsBatchApi,
        private readonly logger: Logger,
    ) {}

    async compute(input: KpiDueInput): Promise<KpiDueCounts> {
        const counts: KpiDueCounts = new Map();
        const { planDate, eventType } = input.fields;
        if (!input.columns.length || !planDate || !eventType) return counts;

        const actionIds = fieldItemIds(
            input.actionItems,
            REPORT_DUE_ACTION_CODES,
        );
        const typeCodesById = dueTypeCodesById(input.typeItems, input.columns);
        if (!actionIds.length || !typeCodesById.size) {
            this.logger.warn(
                `[${input.domain}] «К исполнению»: на портале нет действий ` +
                    '«план»/«перенос» или типов событий групп — показатель пуст',
            );
            return counts;
        }

        const select = [
            'ID',
            eventType.filterKey,
            input.fields.crm?.filterKey,
            input.fields.crmCompany?.filterKey,
            input.fields.crmContact?.filterKey,
        ].filter((key): key is string => !!key);
        const queries: ListElementsBatchQuery[] = input.departament.map(
            user => ({
                key: dueQueryKey(user.ID),
                listId: input.list.listId,
                filter: {
                    [input.list.responsibleId]: user.ID,
                    [input.list.actionId]: actionIds,
                    [input.list.actionTypeId]: [...typeCodesById.keys()],
                    [`>=${planDate.filterKey}`]: input.period.bitrixFrom,
                    [`<${planDate.filterKey}`]: input.period.bitrixTo,
                },
                select,
            }),
        );
        const results = await loadListElementsBatch(this.api, queries, {
            cap: KPI_REPORT_DUE_ROWS_CAP,
            context: KPI_REPORT_DUE_BATCH_CONTEXT,
        });

        for (const user of input.departament) {
            const result = results.get(dueQueryKey(user.ID));
            if (!result) continue;
            if (result.truncated) {
                this.logger.warn(
                    `[${input.domain}] «К исполнению» у сотрудника ${user.ID}: ` +
                        `${result.total} записей за период, учтены первые ` +
                        `${KPI_REPORT_DUE_ROWS_CAP} — показатель занижен`,
                );
            }
            counts.set(
                String(user.ID),
                countDueClients(
                    result.rows,
                    input.columns,
                    input.fields,
                    typeCodesById,
                ),
            );
        }
        return counts;
    }
}
