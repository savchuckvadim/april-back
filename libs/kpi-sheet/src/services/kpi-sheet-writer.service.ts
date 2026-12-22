import { Injectable, Logger } from '@nestjs/common';
import {
    a1Block,
    a1ColumnFrom,
    a1ColumnsFrom,
    a1RowSpan,
    a1Rows,
    type GoogleReadValue,
    type GoogleSheetsRequest,
    type GoogleSpreadsheetSession,
    type GoogleValueRangeWrite,
} from '@lib/google-sheets';
import {
    KPI_SHEET_FIELDS,
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import { toGoogleCell } from '../lib/kpi-sheet-cells.util';
import {
    kpiSheetDayColumnBackfill,
    kpiSheetDayColumnRestored,
} from '../lib/kpi-sheet-day-column.util';
import { kpiSheetDateColumn } from '../lib/kpi-sheet-guards.util';
import {
    kpiSheetHeaderWidth,
    planKpiSheetWrite,
    type KpiSheetSnapshot,
    type KpiSheetWritePlan,
} from '../lib/kpi-sheet-layout.util';
import {
    dateFormatRequest,
    headerRequests,
} from '../lib/kpi-sheet-requests.util';
import type {
    KpiSheetTable,
    KpiSheetWriteSummary,
} from '../types/kpi-sheet-table.type';
import { KpiSheetTabService, type KpiSheetTab } from './kpi-sheet-tab.service';

type SheetRows = readonly (readonly GoogleReadValue[])[];

/** Колонки, читаемые вместе с ключами: ключ, «Дата», «Менеджер» (A–C). */
const KEY_BLOCK_LAST_COLUMN = KPI_SHEET_FIXED_COLUMNS.length - 1;

/** Существующие строки — values:batchUpdate (RAW; null — ячейку не трогать). */
const updateWrites = (
    title: string,
    plan: KpiSheetWritePlan,
): GoogleValueRangeWrite[] =>
    plan.updates.map(update => ({
        range: a1RowSpan(title, update.row, 0, plan.width - 1),
        values: [update.values],
    }));

/** Удаление строк листа (номера с 1, по возрастанию) — снизу вверх. */
const removeRowsRequests = (
    sheetId: number,
    rows: readonly number[],
): GoogleSheetsRequest[] =>
    [...rows].reverse().map(row => ({
        deleteDimension: {
            range: {
                sheetId,
                dimension: 'ROWS' as const,
                startIndex: row - 1,
                endIndex: row,
            },
        },
    }));

/** Шапка листа уже такая, как в плане (наши позиции) — не переписывать. */
function headerUnchanged(header: SheetRows, plan: KpiSheetWritePlan): boolean {
    const same = (
        row: readonly GoogleReadValue[],
        expected: typeof plan.codes,
    ) =>
        expected.every(
            (value, index) =>
                value === null || String(row[index] ?? '') === String(value),
        );
    return (
        same(header[0] ?? [], plan.labels) && same(header[1] ?? [], plan.codes)
    );
}

/**
 * Одним spreadsheets.batchUpdate, по порядку (ревью 21.12, writer#0 и
 * writer#4): метка при принятии своего листа, расширение сетки, шапка (до
 * новых строк — на пустом листе строки иначе встали бы на 1–2), новые
 * строки (маска `userEnteredValue` — формат клиента не сбрасывается) и
 * формат колонки «Дата» (она наша) — у новых строк и у возвращённой
 * колонки «Дата». Даты старых строк возвращённой «Даты» — тут же, вместе с
 * кодом «sheet:day» в шапке: всё или ничего.
 */
function structuralRequests(
    tab: KpiSheetTab,
    plan: KpiSheetWritePlan,
    adopt: readonly GoogleSheetsRequest[],
    snapshot: KpiSheetSnapshot,
): GoogleSheetsRequest[] {
    const { header } = snapshot;
    const dayColumn =
        plan.columnIndex.get(KPI_SHEET_FIXED_COLUMN.day.code) ?? 1;
    const dateFormat =
        plan.appends.length || kpiSheetDayColumnRestored(snapshot, plan)
            ? [dateFormatRequest(tab.sheetId, dayColumn)]
            : [];
    return [
        ...adopt,
        ...(plan.width > tab.columnCount
            ? [
                  {
                      appendDimension: {
                          sheetId: tab.sheetId,
                          dimension: 'COLUMNS' as const,
                          length: plan.width - tab.columnCount,
                      },
                  },
              ]
            : []),
        ...(headerUnchanged(header, plan)
            ? []
            : headerRequests(tab.sheetId, plan.labels, plan.codes)),
        ...kpiSheetDayColumnBackfill(tab.sheetId, snapshot, plan),
        ...(plan.appends.length
            ? [
                  {
                      appendCells: {
                          sheetId: tab.sheetId,
                          rows: plan.appends.map(row => ({
                              values: row.values.map(toGoogleCell),
                          })),
                          fields: KPI_SHEET_FIELDS.value,
                      },
                  },
              ]
            : []),
        ...dateFormat,
    ];
}

/**
 * Запись таблицы «день × сотрудник» на наш лист — идемпотентно: найти
 * (или создать) лист, ОДНИМ чтением взять строки 1–2 и колонки A–C
 * (ключ, «Дата», «Менеджер»), проверить, что лист наш (`claim`: метка,
 * раскладка), а строки не оторваны от ключей (п. 21: «Дата» = день ключа),
 * разложить по коду колонок, затем — сразу — один batchUpdate (метка,
 * сетка, шапка, новые строки, формат даты) и один values:batchUpdate
 * существующих строк по номерам. Чужие колонки и ячейки с null не
 * трогаются; новые коды встают правее любых данных в наших строках.
 * Повтор той же таблицы только обновляет строки — дублей нет.
 */
@Injectable()
export class KpiSheetWriter {
    private readonly logger = new Logger(KpiSheetWriter.name);

    constructor(private readonly tabs: KpiSheetTabService) {}

    async write(
        session: GoogleSpreadsheetSession,
        tabName: string,
        table: KpiSheetTable,
        owner: string,
    ): Promise<KpiSheetWriteSummary> {
        const started = Date.now();
        const tab = await this.tabs.ensure(session, tabName, owner);
        const [headerRange, keysRange] = await session.batchGetValues([
            a1Rows(tab.title, KPI_SHEET_ROWS.labels, KPI_SHEET_ROWS.codes),
            a1ColumnsFrom(
                tab.title,
                0,
                KEY_BLOCK_LAST_COLUMN,
                KPI_SHEET_ROWS.firstData,
            ),
        ]);
        const header = headerRange?.values ?? [];
        const keys = keysRange?.values ?? [];
        const { requests: adopt } = await this.tabs.claim(
            session,
            tab,
            owner,
            header,
            keys,
        );
        const snapshot: KpiSheetSnapshot = {
            header,
            keys,
            dates: await this.datesOf(session, tab, header, keys),
        };
        const plan = await this.clearOfClientColumns(
            session,
            tab,
            snapshot,
            table,
            planKpiSheetWrite(snapshot, table),
        );
        const structural = structuralRequests(tab, plan, adopt, snapshot);
        if (structural.length) {
            await session.batchUpdate(structural, 'шапка и новые строки');
        }
        if (plan.updates.length) {
            await session.batchUpdateValues(updateWrites(tab.title, plan));
        }
        // Удаление — ПОСЛЕДНИМ и снизу вверх: номера обновлений и дописанные
        // строки (они ниже всех старых) от него не сдвигаются.
        if (plan.removals.length) {
            await session.batchUpdate(
                removeRowsRequests(tab.sheetId, plan.removals),
                'удаление строк, которых нет в наборе',
            );
        }
        return {
            tabCreated: tab.created,
            updated: plan.updated,
            appended: plan.appended,
            removed: plan.removals.length,
            columnsAdded: plan.addedCodes.length,
            byDay: plan.byDay,
            requests: session.stats.requests,
            viaProxy: session.stats.viaProxy,
            ms: Date.now() - started,
        };
    }

    /**
     * «Дата» строк ключей: колонка «Дата» в A–C — из того же чтения; клиент
     * сдвинул её дальше — одно чтение этой колонки; клиент её удалил — сверки
     * в этот раз нет (undefined): «Дата» вернётся справа с датами из ключей.
     */
    private async datesOf(
        session: GoogleSpreadsheetSession,
        tab: KpiSheetTab,
        header: SheetRows,
        keys: SheetRows,
    ): Promise<(GoogleReadValue | undefined)[] | undefined> {
        const column = kpiSheetDateColumn(header);
        if (column === null) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} лист «${tab.title}»: колонки «Дата» нет (удалили) — вернётся справа с датами из ключей; сверка строк в этот раз пропущена`,
            );
            return undefined;
        }
        if (column <= KEY_BLOCK_LAST_COLUMN || !keys.length) {
            return keys.map(row => row[column]);
        }
        const [range] = await session.batchGetValues([
            a1ColumnFrom(tab.title, column, KPI_SHEET_ROWS.firstData),
        ]);
        const values = range?.values ?? [];
        return keys.map((_row, index) => values[index]?.[0]);
    }

    /**
     * Новые коды — правее любых данных в наших строках, в т. ч. колонок
     * клиента БЕЗ подписи (смоук 21.12, writer#3). Только когда коды новые
     * и строки есть: одно чтение правее шапки в пределах наших строк, данные
     * есть — план заново с первой свободной колонкой.
     */
    private async clearOfClientColumns(
        session: GoogleSpreadsheetSession,
        tab: KpiSheetTab,
        snapshot: KpiSheetSnapshot,
        table: KpiSheetTable,
        plan: KpiSheetWritePlan,
    ): Promise<KpiSheetWritePlan> {
        const from = kpiSheetHeaderWidth(snapshot.header);
        if (
            !plan.addedCodes.length ||
            !snapshot.keys.length ||
            from >= tab.columnCount
        ) {
            return plan;
        }
        const [right] = await session.batchGetValues([
            a1Block(
                tab.title,
                from,
                KPI_SHEET_ROWS.firstData,
                tab.columnCount - 1,
                KPI_SHEET_ROWS.firstData + snapshot.keys.length - 1,
            ),
        ]);
        const used = Math.max(
            0,
            ...(right?.values ?? []).map(row => row.length),
        );
        return used
            ? planKpiSheetWrite(
                  { ...snapshot, minFreeColumn: from + used },
                  table,
              )
            : plan;
    }
}
