import type { Logger } from '@nestjs/common';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { Filter, FilterInnerCode } from '../../shared/dto/kpi.dto';
import {
    loadListElementsBatch,
    type ListElementsBatchApi,
    type ListElementsBatchQuery,
} from '../../shared/lib/list-elements-batch.util';
import {
    KPI_REPORT_BREAKDOWN_BATCH_CONTEXT,
    KPI_REPORT_BREAKDOWN_ROWS_CAP,
} from '../constants/report-queue.const';
import {
    reportCellKey,
    type ReportTruncatedCells,
} from '../lib/report-truncation.util';
import {
    breakdownRowOf,
    countBreakdownColumn,
    type ReportBreakdownColumn,
    type ReportBreakdownFields,
    type ReportBreakdownRow,
} from '../lib/report-breakdown.util';

/** userId → innerCode подколонки → число записей. */
export type KpiBreakdownCounts = Map<string, Map<FilterInnerCode, number>>;

export interface KpiBreakdownInput {
    domain: string;
    departament: readonly BXUserDto[];
    listId: string;
    /** Подколонки строки; пусто — считать нечего, запросов нет. */
    columns: readonly ReportBreakdownColumn[];
    /** Запрошенные действия отчёта — из них берутся колонки-источники. */
    reported: readonly Filter[];
    fields: ReportBreakdownFields;
    /** Фильтр основной команды «сотрудник × действие» (тот же, что у result_total). */
    filterOf(user: BXUserDto, action: Filter): Record<string, unknown>;
    /**
     * Сюда — подколонки, посчитанные по неполной выборке источника; на счёт
     * не влияет, нужно сверке хранилища.
     */
    truncated?: ReportTruncatedCells;
}

const breakdownQueryKey = (
    userId: string | number,
    innerCode: FilterInnerCode,
): string => `bd_user_${userId}_${innerCode}`;

/**
 * Подколонки признаков и типа клиента: записи колонок-источников (действия
 * подколонок; у сводных — их состав) читаются выборкой с полями признаков
 * и типа клиента по тем же фильтрам, что у базовой колонки (сотрудник ×
 * действие × тип(ы) × период), и считаются здесь. Одна команда на
 * сотрудника и источник; первые страницы — одним strict-батчем, хвосты —
 * вторым (`loadListElementsBatch`), объём — предохранитель с
 * предупреждением. Команды копятся на том же инстансе api — вызывать
 * только после отправки прежнего батча. НЕ Injectable.
 */
export class KpiBreakdownCalculator {
    constructor(
        private readonly api: ListElementsBatchApi,
        private readonly logger: Logger,
    ) {}

    async compute(input: KpiBreakdownInput): Promise<KpiBreakdownCounts> {
        const counts: KpiBreakdownCounts = new Map();
        if (!input.columns.length) return counts;

        const sources = this.sourceActions(input);
        const select = [
            'ID',
            ...[input.fields.tags, input.fields.clientType].flatMap(field =>
                field ? [field.filterKey] : [],
            ),
        ];
        const queries: ListElementsBatchQuery[] = input.departament.flatMap(
            user =>
                sources.map(action => ({
                    key: breakdownQueryKey(user.ID, action.innerCode),
                    listId: input.listId,
                    filter: input.filterOf(user, action),
                    select,
                })),
        );
        const results = await loadListElementsBatch(this.api, queries, {
            cap: KPI_REPORT_BREAKDOWN_ROWS_CAP,
            context: KPI_REPORT_BREAKDOWN_BATCH_CONTEXT,
        });

        for (const user of input.departament) {
            const rowsBySource = new Map<
                FilterInnerCode,
                ReportBreakdownRow[]
            >();
            for (const action of sources) {
                const result = results.get(
                    breakdownQueryKey(user.ID, action.innerCode),
                );
                if (!result) continue;
                if (result.truncated) {
                    this.logger.warn(
                        `[${input.domain}] подколонки «${action.innerCode}» у ` +
                            `сотрудника ${user.ID}: ${result.total} записей за ` +
                            `период, учтены первые ${KPI_REPORT_BREAKDOWN_ROWS_CAP}` +
                            ' — подколонки занижены',
                    );
                    this.markTruncated(input, user, action.innerCode);
                }
                rowsBySource.set(
                    action.innerCode,
                    result.rows.map(row => breakdownRowOf(row, input.fields)),
                );
            }
            counts.set(
                String(user.ID),
                new Map(
                    input.columns.map(column => [
                        column.innerCode,
                        countBreakdownColumn(column, rowsBySource),
                    ]),
                ),
            );
        }
        return counts;
    }

    /** Подколонки с этим источником — в неполные ячейки сотрудника. */
    private markTruncated(
        input: KpiBreakdownInput,
        user: BXUserDto,
        source: FilterInnerCode,
    ): void {
        for (const column of input.columns) {
            if (column.sourceInnerCodes.includes(source)) {
                input.truncated?.add(reportCellKey(user.ID, column.innerCode));
            }
        }
    }

    /** Действия-источники подколонок: по одному на innerCode, в порядке отчёта. */
    private sourceActions(input: KpiBreakdownInput): Filter[] {
        const needed = new Set(
            input.columns.flatMap(column => column.sourceInnerCodes),
        );
        const seen = new Set<FilterInnerCode>();
        return input.reported.filter(action => {
            if (!needed.has(action.innerCode) || seen.has(action.innerCode)) {
                return false;
            }
            seen.add(action.innerCode);
            return true;
        });
    }
}
