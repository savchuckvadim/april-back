import { Injectable } from '@nestjs/common';
import {
    a1ColumnFrom,
    a1RowSpan,
    a1Rows,
    type GoogleRowData,
    type GoogleSheetsRequest,
    type GoogleSpreadsheetSession,
    type GoogleValueRangeWrite,
} from '@lib/google-sheets';
import {
    KPI_SHEET_FIELDS,
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import { toGoogleCell } from '../lib/kpi-sheet-cells.util';
import {
    planKpiSheetWrite,
    type KpiSheetWritePlan,
} from '../lib/kpi-sheet-layout.util';
import type {
    KpiSheetTable,
    KpiSheetWriteSummary,
} from '../types/kpi-sheet-table.type';
import { KpiSheetTabService, type KpiSheetTab } from './kpi-sheet-tab.service';

/** Шапка и существующие строки — одним values:batchUpdate (RAW). */
function valueWrites(
    tabName: string,
    plan: KpiSheetWritePlan,
): GoogleValueRangeWrite[] {
    const last = plan.width - 1;
    return [
        {
            range: a1RowSpan(tabName, KPI_SHEET_ROWS.labels, 0, last),
            values: [plan.labels],
        },
        {
            range: a1RowSpan(tabName, KPI_SHEET_ROWS.codes, 0, last),
            values: [plan.codes],
        },
        ...plan.updates.map(update => ({
            range: a1RowSpan(tabName, update.row, 0, last),
            values: [update.values],
        })),
    ];
}

/** Расширить сетку вправо под новые колонки (или ничего). */
function widenRequests(
    tab: KpiSheetTab,
    plan: KpiSheetWritePlan,
): GoogleSheetsRequest[] {
    return plan.width > tab.columnCount
        ? [
              {
                  appendDimension: {
                      sheetId: tab.sheetId,
                      dimension: 'COLUMNS',
                      length: plan.width - tab.columnCount,
                  },
              },
          ]
        : [];
}

/** Новые строки: у колонки «Дата» — формат даты. */
function appendedRows(plan: KpiSheetWritePlan): GoogleRowData[] {
    const dayIndex = plan.columnIndex.get(KPI_SHEET_FIXED_COLUMN.day.code);
    return plan.appends.map(row => ({
        values: row.values.map((value, index) =>
            toGoogleCell(value, index === dayIndex),
        ),
    }));
}

/**
 * Запись таблицы «день × сотрудник» на наш лист — идемпотентно: найти
 * (или создать) лист, ОДНИМ чтением взять строки 1–2 и колонку ключей,
 * разложить по коду колонок (`planKpiSheetWrite`), затем — сразу, чтобы
 * окно между чтением и записью было минимальным, — расширить сетку и
 * дописать новые строки (appendCells: строки вставляются после последней
 * строки с данными, номера существующих не сдвигаются) и одним
 * values:batchUpdate (RAW) записать шапку и существующие строки по
 * вычисленным номерам. Чужие колонки — null (не трогаются). Повтор
 * той же таблицы только обновляет строки — дублей нет.
 */
@Injectable()
export class KpiSheetWriter {
    constructor(private readonly tabs: KpiSheetTabService) {}

    async write(
        session: GoogleSpreadsheetSession,
        tabName: string,
        table: KpiSheetTable,
    ): Promise<KpiSheetWriteSummary> {
        const started = Date.now();
        const tab = await this.tabs.ensure(session, tabName);
        const [header, keys] = await session.batchGetValues([
            a1Rows(tab.title, KPI_SHEET_ROWS.labels, KPI_SHEET_ROWS.codes),
            a1ColumnFrom(tab.title, 0, KPI_SHEET_ROWS.firstData),
        ]);
        const plan = planKpiSheetWrite(
            { header: header?.values ?? [], keys: keys?.values ?? [] },
            table,
        );
        const widen = widenRequests(tab, plan);
        if (widen.length || plan.appends.length) {
            await session.appendRows(
                tab.sheetId,
                appendedRows(plan),
                KPI_SHEET_FIELDS.valueAndNumberFormat,
                widen,
            );
        }
        await session.batchUpdateValues(valueWrites(tab.title, plan));
        return {
            tabCreated: tab.created,
            updated: plan.updated,
            appended: plan.appended,
            columnsAdded: plan.addedCodes.length,
            byDay: plan.byDay,
            requests: session.stats.requests,
            viaProxy: session.stats.viaProxy,
            ms: Date.now() - started,
        };
    }
}
