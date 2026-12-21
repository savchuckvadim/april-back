import { randomInt } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
    GOOGLE_SHEETS_ERROR,
    isGoogleSheetsError,
    type GoogleSheetProperties,
    type GoogleSheetsRequest,
    type GoogleSpreadsheetSession,
} from '@lib/google-sheets';
import {
    KPI_SHEET_DATE_FORMAT,
    KPI_SHEET_FIELDS,
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_NEW_TAB_GRID,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';

/** Наш лист в файле: свойства и создан ли он сейчас. */
export interface KpiSheetTab {
    /** Название файла. */
    fileTitle: string | null;
    sheetId: number;
    title: string;
    rowCount: number;
    columnCount: number;
    /** Создан этим вызовом. */
    created: boolean;
}

/** Предел id листа (int32), id выбираем сами — чтобы оформить лист тем же запросом. */
const SHEET_ID_MAX = 2_147_483_647;

/** Индекс постоянной колонки (с 0) в порядке постоянных колонок. */
const fixedIndex = (code: string): number =>
    KPI_SHEET_FIXED_COLUMNS.findIndex(column => column.code === code);

/**
 * Запросы оформления нового листа (тем же batchUpdate, что и создание —
 * всё или ничего): шапка постоянных колонок (подписи и коды), строка кодов
 * и колонка ключей скрыты, у колонки «Дата» формат даты.
 */
export function newTabRequests(sheetId: number): GoogleSheetsRequest[] {
    const hide = (dimension: 'ROWS' | 'COLUMNS', start: number) => ({
        updateDimensionProperties: {
            range: {
                sheetId,
                dimension,
                startIndex: start,
                endIndex: start + 1,
            },
            properties: { hiddenByUser: true },
            fields: KPI_SHEET_FIELDS.hidden,
        },
    });
    const dayColumn = fixedIndex(KPI_SHEET_FIXED_COLUMN.day.code);
    return [
        {
            updateCells: {
                start: { sheetId, rowIndex: 0, columnIndex: 0 },
                rows: [
                    {
                        values: KPI_SHEET_FIXED_COLUMNS.map(column => ({
                            userEnteredValue: { stringValue: column.title },
                        })),
                    },
                    {
                        values: KPI_SHEET_FIXED_COLUMNS.map(column => ({
                            userEnteredValue: { stringValue: column.code },
                        })),
                    },
                ],
                fields: KPI_SHEET_FIELDS.value,
            },
        },
        hide('ROWS', KPI_SHEET_ROWS.codes - 1),
        hide('COLUMNS', fixedIndex(KPI_SHEET_FIXED_COLUMN.key.code)),
        {
            repeatCell: {
                range: {
                    sheetId,
                    startRowIndex: KPI_SHEET_ROWS.firstData - 1,
                    startColumnIndex: dayColumn,
                    endColumnIndex: dayColumn + 1,
                },
                cell: {
                    userEnteredFormat: {
                        numberFormat: { ...KPI_SHEET_DATE_FORMAT },
                    },
                },
                fields: KPI_SHEET_FIELDS.numberFormat,
            },
        },
    ];
}

const toTab = (
    fileTitle: string | null,
    properties: GoogleSheetProperties,
    created: boolean,
): KpiSheetTab => ({
    fileTitle,
    sheetId: properties.sheetId,
    title: properties.title,
    rowCount:
        properties.gridProperties?.rowCount ?? KPI_SHEET_NEW_TAB_GRID.rowCount,
    columnCount:
        properties.gridProperties?.columnCount ??
        KPI_SHEET_NEW_TAB_GRID.columnCount,
    created,
});

/**
 * Наш лист в таблице клиента: найти по точному имени, нет — создать
 * одним запросом с шапкой и оформлением. Чужие листы не трогаются. Гонка
 * создания (лист появился между чтением и созданием) — перечитать.
 */
@Injectable()
export class KpiSheetTabService {
    private readonly logger = new Logger(KpiSheetTabService.name);

    /** Наш лист, если он есть (одно чтение свойств файла). */
    async find(
        session: GoogleSpreadsheetSession,
        tabName: string,
    ): Promise<{ fileTitle: string | null; tab: KpiSheetTab | null }> {
        const meta = await session.getSpreadsheet();
        const fileTitle = meta.properties?.title ?? null;
        const found = (meta.sheets ?? []).find(
            sheet => sheet.properties.title === tabName,
        );
        return {
            fileTitle,
            tab: found ? toTab(fileTitle, found.properties, false) : null,
        };
    }

    /** Наш лист; нет — создать с шапкой. `known` — уже прочитанное `find`. */
    async ensure(
        session: GoogleSpreadsheetSession,
        tabName: string,
        known?: { fileTitle: string | null; tab: KpiSheetTab | null },
    ): Promise<KpiSheetTab> {
        const { fileTitle, tab } = known ?? (await this.find(session, tabName));
        if (tab) return tab;
        const sheetId = randomInt(1, SHEET_ID_MAX);
        try {
            const created = await session.addSheet(
                {
                    sheetId,
                    title: tabName,
                    gridProperties: { ...KPI_SHEET_NEW_TAB_GRID },
                },
                newTabRequests(sheetId),
            );
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} лист «${tabName}» создан в файле «${fileTitle ?? session.spreadsheetId}»`,
            );
            return toTab(
                fileTitle,
                created ?? {
                    sheetId,
                    title: tabName,
                    gridProperties: { ...KPI_SHEET_NEW_TAB_GRID },
                },
                true,
            );
        } catch (error) {
            if (
                !isGoogleSheetsError(error) ||
                error.code !== GOOGLE_SHEETS_ERROR.badRequest
            ) {
                throw error;
            }
            const again = await this.find(session, tabName);
            if (again.tab) return again.tab;
            throw error;
        }
    }
}
