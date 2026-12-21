import type { Logger } from '@nestjs/common';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import {
    loadListElementsBatch,
    type ListElementsBatchApi,
    type ListElementsBatchQuery,
} from '../../shared/lib/list-elements-batch.util';
import {
    KPI_REPORT_BREAKDOWN_ROWS_CAP,
    KPI_REPORT_TAG_INDICATORS_BATCH_CONTEXT,
} from '../constants/report-queue.const';
import type { ReportBreakdownFields } from '../lib/report-breakdown.util';
import {
    tagRowOfListElement,
    type ReportBindingFields,
} from '../lib/report-tag-rows.util';
import {
    countTagIndicator,
    tagIndicatorTags,
    type ReportTagIndicatorColumn,
} from '../lib/report-tag-indicators.util';
import {
    reportCellKey,
    type ReportTruncatedCells,
} from '../lib/report-truncation.util';
import type { KpiBreakdownCounts } from './kpi-breakdown.calculator';

export interface KpiTagIndicatorsInput {
    domain: string;
    departament: readonly BXUserDto[];
    listId: string;
    /** Колонки признаков строки; пусто — считать нечего, запросов нет. */
    columns: readonly ReportTagIndicatorColumn[];
    fields: ReportBreakdownFields;
    /** Привязки записи: различные клиенты и сделки считаются по ним. */
    bindings: ReportBindingFields;
    /** Фильтр «сотрудник × период» (тот же, что у остальных колонок). */
    filterOf(user: BXUserDto): Record<string, unknown>;
    /** Сюда — колонки, посчитанные по неполной выборке (для сверки хранилища). */
    truncated?: ReportTruncatedCells;
}

const queryKey = (userId: string | number): string => `tg_user_${userId}`;

/**
 * Колонки автоматических признаков («Взято в работу», «На решение»):
 * записи сотрудника за период, у которых в поле «Признаки события» есть
 * признак колонки, — одна выборка на сотрудника по всем признакам сразу
 * (точное совпадение по полю, любой тип и действие), счёт здесь. Первые
 * страницы — одним strict-батчем, хвосты — вторым; объём — предохранитель
 * с предупреждением. Команды копятся на том же инстансе api — вызывать
 * после отправки прежнего батча. НЕ Injectable.
 */
export class KpiTagIndicatorsCalculator {
    constructor(
        private readonly api: ListElementsBatchApi,
        private readonly logger: Logger,
    ) {}

    async compute(input: KpiTagIndicatorsInput): Promise<KpiBreakdownCounts> {
        const counts: KpiBreakdownCounts = new Map();
        const tags = input.fields.tags;
        if (!input.columns.length || !tags) return counts;

        const select = [
            'ID',
            tags.filterKey,
            ...[
                input.fields.clientType,
                input.bindings.crm,
                input.bindings.company,
                input.bindings.eventDate,
            ].flatMap(field => (field ? [field.filterKey] : [])),
        ];
        const queries: ListElementsBatchQuery[] = input.departament.map(
            user => ({
                key: queryKey(user.ID),
                listId: input.listId,
                filter: {
                    ...input.filterOf(user),
                    [`=${tags.filterKey}`]: tagIndicatorTags(input.columns),
                },
                select,
            }),
        );
        const results = await loadListElementsBatch(this.api, queries, {
            cap: KPI_REPORT_BREAKDOWN_ROWS_CAP,
            context: KPI_REPORT_TAG_INDICATORS_BATCH_CONTEXT,
        });

        for (const user of input.departament) {
            const result = results.get(queryKey(user.ID));
            if (result?.truncated) {
                this.logger.warn(
                    `[${input.domain}] колонки автоматических признаков у ` +
                        `сотрудника ${user.ID}: ${result.total} записей за ` +
                        `период, учтены первые ${KPI_REPORT_BREAKDOWN_ROWS_CAP}` +
                        ' — колонки занижены',
                );
                for (const column of input.columns) {
                    input.truncated?.add(
                        reportCellKey(user.ID, column.innerCode),
                    );
                }
            }
            const rows = (result?.rows ?? []).map(row =>
                tagRowOfListElement(row, input.fields, input.bindings),
            );
            counts.set(
                String(user.ID),
                new Map(
                    input.columns.map(column => [
                        column.innerCode,
                        countTagIndicator(column, rows),
                    ]),
                ),
            );
        }
        return counts;
    }
}
