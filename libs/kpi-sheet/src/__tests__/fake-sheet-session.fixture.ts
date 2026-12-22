import type {
    GoogleBatchUpdateResponse,
    GoogleCellData,
    GoogleDeveloperMetadata,
    GoogleReadValue,
    GoogleSheetProperties,
    GoogleSheetsCallStats,
    GoogleSheetsRequest,
    GoogleSpreadsheetMeta,
    GoogleSpreadsheetSession,
    GoogleValueRange,
    GoogleValueRangeWrite,
} from '@lib/google-sheets';

/** Лист в памяти: ячейки (строка, колонка с 0), метки и оформление. */
export interface FakeTab {
    properties: GoogleSheetProperties;
    cells: (GoogleReadValue | undefined)[][];
    /** Строки/колонки, скрытые запросами. */
    hidden: string[];
    /** Колонки (с 0) с форматом даты со строки данных (repeatCell). */
    dateColumns: Set<number>;
    /** Строки (с 0) с переносом слов (repeatCell). */
    wrapRows: Set<number>;
    /** Метки листа (developerMetadata). */
    metadata: GoogleDeveloperMetadata[];
}

/** Новый лист в памяти (для тестов — лист клиента или наш без метки). */
export const fakeTab = (
    sheetId: number,
    title: string,
    cells: (GoogleReadValue | undefined)[][] = [],
    metadata: GoogleDeveloperMetadata[] = [],
): FakeTab => ({
    properties: {
        sheetId,
        title,
        gridProperties: { rowCount: 1000, columnCount: 26 },
    },
    cells,
    hidden: [],
    dateColumns: new Set(),
    wrapRows: new Set(),
    metadata,
});

const indexOf = (letters: string): number =>
    [...letters].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) -
    1;

/** Разбор наших A1-диапазонов: 'имя', 'имя'!1:2, 'имя'!A3:C, 'имя'!A5:K5. */
function parseRange(range: string): {
    title: string;
    fromRow: number;
    toRow: number | null;
    fromCol: number;
    toCol: number | null;
} {
    const match = /^'((?:[^']|'')*)'(?:!(.+))?$/.exec(range);
    if (!match) throw new Error(`неизвестный диапазон ${range}`);
    const title = match[1].replace(/''/g, "'");
    const body = match[2];
    if (body === undefined) {
        return { title, fromRow: 0, toRow: null, fromCol: 0, toCol: null };
    }
    const rows = /^(\d+):(\d+)$/.exec(body);
    if (rows) {
        return {
            title,
            fromRow: +rows[1] - 1,
            toRow: +rows[2] - 1,
            fromCol: 0,
            toCol: null,
        };
    }
    const column = /^([A-Z]+)(\d+):([A-Z]+)$/.exec(body);
    if (column) {
        return {
            title,
            fromRow: +column[2] - 1,
            toRow: null,
            fromCol: indexOf(column[1]),
            toCol: indexOf(column[3]),
        };
    }
    const span = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(body);
    if (!span) throw new Error(`неизвестный диапазон ${range}`);
    return {
        title,
        fromRow: +span[2] - 1,
        toRow: +span[4] - 1,
        fromCol: indexOf(span[1]),
        toCol: indexOf(span[3]),
    };
}

const cellValue = (cell: GoogleCellData): GoogleReadValue | undefined => {
    const value = cell.userEnteredValue;
    return value?.numberValue ?? value?.stringValue ?? value?.boolValue;
};

/**
 * Поддельная операция с таблицей: тот же интерфейс, что у настоящей, но
 * лист — массив в памяти. Хватает, чтобы прогнать запись целиком
 * (создание листа, чтение шапки и ключей, дописывание, запись по адресам)
 * и повтор.
 */
export class FakeSheetSession {
    readonly spreadsheetId = 'fake-sheet';
    readonly stats: GoogleSheetsCallStats = {
        requests: 0,
        retries: 0,
        viaProxy: false,
    };
    readonly tabs: FakeTab[] = [];
    readonly calls: string[] = [];

    constructor(readonly fileTitle = 'KPI клиента') {}

    asSession(): GoogleSpreadsheetSession {
        return this as unknown as GoogleSpreadsheetSession;
    }

    tab(title: string): FakeTab {
        const tab = this.tabs.find(item => item.properties.title === title);
        if (!tab) throw new Error(`нет листа ${title}`);
        return tab;
    }

    getSpreadsheet(): Promise<GoogleSpreadsheetMeta> {
        this.track('get');
        return Promise.resolve({
            properties: { title: this.fileTitle },
            sheets: this.tabs.map(tab => ({
                properties: { ...tab.properties },
                ...(tab.metadata.length
                    ? {
                          developerMetadata: tab.metadata.map(item => ({
                              ...item,
                          })),
                      }
                    : {}),
            })),
        });
    }

    addSheet(
        properties: Partial<GoogleSheetProperties> & { title: string },
        extra: readonly GoogleSheetsRequest[] = [],
    ): Promise<GoogleSheetProperties> {
        const created: GoogleSheetProperties = {
            sheetId: properties.sheetId ?? this.tabs.length + 1,
            title: properties.title,
            gridProperties: {
                rowCount: 1000,
                columnCount: 26,
                ...properties.gridProperties,
            },
        };
        this.tabs.push({
            ...fakeTab(created.sheetId, created.title),
            properties: created,
        });
        this.apply(extra);
        this.track('addSheet');
        return Promise.resolve(created);
    }

    batchUpdate(
        requests: readonly GoogleSheetsRequest[],
    ): Promise<GoogleBatchUpdateResponse> {
        this.apply(requests);
        this.track('batchUpdate');
        return Promise.resolve({});
    }

    batchGetValues(ranges: readonly string[]): Promise<GoogleValueRange[]> {
        this.track('batchGet');
        return Promise.resolve(
            ranges.map(range => {
                const parsed = parseRange(range);
                const tab = this.tab(parsed.title);
                const last = parsed.toRow ?? tab.cells.length - 1;
                const values: GoogleReadValue[][] = [];
                for (let row = parsed.fromRow; row <= last; row += 1) {
                    const source = tab.cells[row] ?? [];
                    const to = parsed.toCol ?? source.length - 1;
                    const slice = source
                        .slice(parsed.fromCol, to + 1)
                        .map(value => value ?? '');
                    while (slice.length && slice[slice.length - 1] === '')
                        slice.pop();
                    values.push(slice);
                }
                while (values.length && !values[values.length - 1].length)
                    values.pop();
                return { range, values };
            }),
        );
    }

    batchUpdateValues(data: readonly GoogleValueRangeWrite[]): Promise<object> {
        for (const item of data) {
            const parsed = parseRange(item.range);
            const tab = this.tab(parsed.title);
            item.values.forEach((rowValues, rowOffset) => {
                rowValues.forEach((value, colOffset) => {
                    const column = parsed.fromCol + colOffset;
                    if (value === null) return;
                    if (
                        column >=
                        (tab.properties.gridProperties?.columnCount ?? 0)
                    ) {
                        throw new Error('exceeds grid limits');
                    }
                    this.set(
                        tab,
                        parsed.fromRow + rowOffset,
                        column,
                        typeof value === 'boolean' ? String(value) : value,
                    );
                });
            });
        }
        this.track('batchUpdateValues');
        return Promise.resolve({});
    }

    private set(
        tab: FakeTab,
        row: number,
        column: number,
        value: GoogleReadValue,
    ): void {
        while (tab.cells.length <= row) tab.cells.push([]);
        tab.cells[row][column] = value;
    }

    private byId(sheetId: number): FakeTab {
        const tab = this.tabs.find(item => item.properties.sheetId === sheetId);
        if (!tab) throw new Error(`нет листа ${sheetId}`);
        return tab;
    }

    private apply(requests: readonly GoogleSheetsRequest[]): void {
        for (const request of requests) {
            if ('createDeveloperMetadata' in request) {
                const { developerMetadata } = request.createDeveloperMetadata;
                this.byId(developerMetadata.location.sheetId).metadata.push({
                    metadataKey: developerMetadata.metadataKey,
                    metadataValue: developerMetadata.metadataValue,
                });
            } else if ('repeatCell' in request) {
                const { range, cell } = request.repeatCell;
                const tab = this.byId(range.sheetId);
                if (cell.userEnteredFormat?.numberFormat?.type === 'DATE') {
                    tab.dateColumns.add(range.startColumnIndex ?? 0);
                }
                if (cell.userEnteredFormat?.wrapStrategy === 'WRAP') {
                    tab.wrapRows.add(range.startRowIndex ?? 0);
                }
            } else if ('updateCells' in request) {
                const { start, rows } = request.updateCells;
                const tab = this.byId(start.sheetId);
                rows.forEach((row, offset) =>
                    row.values.forEach((cell, column) => {
                        const value = cellValue(cell);
                        if (value !== undefined)
                            this.set(
                                tab,
                                start.rowIndex + offset,
                                start.columnIndex + column,
                                value,
                            );
                    }),
                );
            } else if ('updateDimensionProperties' in request) {
                const { range } = request.updateDimensionProperties;
                this.byId(range.sheetId).hidden.push(
                    `${range.dimension}:${range.startIndex}`,
                );
            } else if ('deleteDimension' in request) {
                const { range } = request.deleteDimension;
                this.byId(range.sheetId).cells.splice(
                    range.startIndex,
                    range.endIndex - range.startIndex,
                );
            } else if ('appendDimension' in request) {
                const grid =
                    this.byId(request.appendDimension.sheetId).properties
                        .gridProperties ?? {};
                grid.columnCount =
                    (grid.columnCount ?? 0) + request.appendDimension.length;
            } else if ('appendCells' in request) {
                const tab = this.byId(request.appendCells.sheetId);
                let last = tab.cells.length - 1;
                while (
                    last >= 0 &&
                    !(tab.cells[last] ?? []).some(
                        value => value !== undefined && value !== '',
                    )
                )
                    last -= 1;
                request.appendCells.rows.forEach((row, offset) => {
                    row.values.forEach((cell, column) => {
                        const value = cellValue(cell);
                        if (value !== undefined)
                            this.set(tab, last + 1 + offset, column, value);
                    });
                });
            }
        }
    }

    private track(name: string): void {
        this.calls.push(name);
        this.stats.requests += 1;
    }
}
