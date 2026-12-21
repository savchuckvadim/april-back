import { randomInt } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
    GOOGLE_SHEETS_ERROR,
    isGoogleSheetsError,
    quoteSheetName,
    type GoogleReadValue,
    type GoogleSheetMeta,
    type GoogleSheetsRequest,
    type GoogleSpreadsheetSession,
} from '@lib/google-sheets';
import {
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_NEW_TAB_GRID,
    KPI_SHEET_TAB_MARKER_KEY,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KPI_SHEET_LAYOUT_TEXT,
    KpiSheetError,
} from '../constants/kpi-sheet-messages.const';
import {
    kpiSheetHasHeader,
    kpiSheetHasKeyCode,
    kpiSheetLooksEmpty,
} from '../lib/kpi-sheet-guards.util';
import { markerRequest, newTabRequests } from '../lib/kpi-sheet-requests.util';

/** Наш лист в файле: свойства, метка и создан ли он сейчас. */
export interface KpiSheetTab {
    /** Название файла. */
    fileTitle: string | null;
    sheetId: number;
    title: string;
    rowCount: number;
    columnCount: number;
    /** Создан этим вызовом. */
    created: boolean;
    /** Домен портала из метки листа; метки нет — null. */
    owner: string | null;
}

type SheetRows = readonly (readonly GoogleReadValue[])[];

/** Итог `claim`: что выполнить до записи и совсем ли пуст лист. */
export interface KpiSheetClaim {
    /** Метка при принятии своего листа без метки; лист уже наш — []. */
    requests: GoogleSheetsRequest[];
    /** Лист совсем пуст (ни шапки, ни одной ячейки) — шапку можно писать с нуля. */
    empty: boolean;
}

/** Предел id листа (int32), id выбираем сами — чтобы оформить лист тем же запросом. */
const SHEET_ID_MAX = 2_147_483_647;

const toTab = (
    fileTitle: string | null,
    sheet: GoogleSheetMeta,
    created: boolean,
): KpiSheetTab => ({
    fileTitle,
    sheetId: sheet.properties.sheetId,
    title: sheet.properties.title,
    rowCount:
        sheet.properties.gridProperties?.rowCount ??
        KPI_SHEET_NEW_TAB_GRID.rowCount,
    columnCount:
        sheet.properties.gridProperties?.columnCount ??
        KPI_SHEET_NEW_TAB_GRID.columnCount,
    created,
    owner:
        (sheet.developerMetadata ?? []).find(
            item => item.metadataKey === KPI_SHEET_TAB_MARKER_KEY,
        )?.metadataValue ?? null,
});

/**
 * Наш лист в таблице клиента — по МЕТКЕ, а не по названию (ревью 21.12,
 * writer#1, surface#1): найти по точному имени, нет — создать одним
 * запросом с меткой портала, шапкой и оформлением. Перед записью и в
 * «Проверить доступ» — одна проверка `claim`: метка нашего портала —
 * пишем; другого — отказ; метки нет, а лист разложен как наш (A2 — код
 * ключа) или совсем пуст — принимаем и ставим метку; иначе — «лист не
 * наш». Наш лист без шапки, но не пустой (шапку стёрли, строки остались) —
 * стоп «шапку стёрли»: раскладывать колонки заново по старым строкам нельзя
 * (ревью writer#0). Чужие листы не трогаются. Гонка создания — перечитать.
 */
@Injectable()
export class KpiSheetTabService {
    private readonly logger = new Logger(KpiSheetTabService.name);

    /** Наш лист, если он есть (одно чтение свойств файла с метками). */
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
            tab: found ? toTab(fileTitle, found, false) : null,
        };
    }

    /** Наш лист; нет — создать с меткой и шапкой. `known` — уже прочитанное `find`. */
    async ensure(
        session: GoogleSpreadsheetSession,
        tabName: string,
        owner: string,
        known?: { fileTitle: string | null; tab: KpiSheetTab | null },
    ): Promise<KpiSheetTab> {
        const { fileTitle, tab } = known ?? (await this.find(session, tabName));
        if (tab) return tab;
        const sheetId = randomInt(1, SHEET_ID_MAX);
        try {
            const properties = await session.addSheet(
                {
                    sheetId,
                    title: tabName,
                    gridProperties: { ...KPI_SHEET_NEW_TAB_GRID },
                },
                newTabRequests(sheetId, owner),
            );
            this.logger.log(
                `${KPI_SHEET_LOG_TAG} лист «${tabName}» создан в файле «${fileTitle ?? session.spreadsheetId}» (метка ${owner})`,
            );
            return { ...toTab(fileTitle, { properties }, true), owner };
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

    /**
     * Можно ли писать лист портала `owner` (общая проверка записи и «Проверить
     * доступ»): запросы до записи и пуст ли лист. Метка другого портала, чужой
     * непустой лист, наш лист со стёртой шапкой — ошибка, ничего не пишется.
     * `header` — строки 1–2, `keys` — строки с 3-й (колонка A слева).
     */
    async claim(
        session: GoogleSpreadsheetSession,
        tab: KpiSheetTab,
        owner: string,
        header: SheetRows,
        keys: SheetRows,
    ): Promise<KpiSheetClaim> {
        if (tab.owner !== null && tab.owner !== owner) {
            throw new KpiSheetError(
                KPI_SHEET_ERROR.otherPortal,
                `лист «${tab.title}» помечен порталом ${tab.owner}`,
            );
        }
        const ours = tab.owner === owner;
        const adopt = ours ? [] : [markerRequest(tab.sheetId, owner)];
        if (ours ? kpiSheetHasHeader(header) : kpiSheetHasKeyCode(header)) {
            if (!ours) this.adopted(tab, owner);
            return { requests: adopt, empty: false };
        }
        if (await this.isEmpty(session, tab, header, keys)) {
            if (!ours) this.adopted(tab, owner);
            return { requests: adopt, empty: true };
        }
        if (ours) {
            throw new KpiSheetError(
                KPI_SHEET_ERROR.layoutBroken,
                `наш лист «${tab.title}»: строк 1–2 нет, а строки ниже есть — шапку стёрли`,
                KPI_SHEET_LAYOUT_TEXT.headerErased,
            );
        }
        throw new KpiSheetError(
            KPI_SHEET_ERROR.layoutBroken,
            `лист «${tab.title}» без метки и не пуст — не наш`,
            KPI_SHEET_LAYOUT_TEXT.foreignTab,
        );
    }

    private adopted(tab: KpiSheetTab, owner: string): void {
        this.logger.log(
            `${KPI_SHEET_LOG_TAG} лист «${tab.title}» без метки принят как наш (${owner})`,
        );
    }

    /** Лист совсем пуст: шапки и ключей нет — и во всём листе ни одной ячейки. */
    private async isEmpty(
        session: GoogleSpreadsheetSession,
        tab: KpiSheetTab,
        header: SheetRows,
        keys: SheetRows,
    ): Promise<boolean> {
        if (!kpiSheetLooksEmpty(header, keys)) return false;
        const [whole] = await session.batchGetValues([
            quoteSheetName(tab.title),
        ]);
        return !(whole?.values ?? []).some(row =>
            row.some(value => String(value).trim() !== ''),
        );
    }
}
