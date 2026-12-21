import { KPI_SHEET_TAB_MARKER_KEY } from '../constants/kpi-sheet.const';
import {
    headerRequests,
    markerRequest,
    newTabRequests,
} from '../lib/kpi-sheet-requests.util';

const kinds = (requests: ReturnType<typeof newTabRequests>) =>
    requests.map(request => Object.keys(request)[0]);

describe('kpi-sheet-requests.util', () => {
    it('метка листа: ключ-константа, значение — домен портала, видна документу', () => {
        expect(markerRequest(5, 'alfacentr.bitrix24.ru')).toEqual({
            createDeveloperMetadata: {
                developerMetadata: {
                    metadataKey: KPI_SHEET_TAB_MARKER_KEY,
                    metadataValue: 'alfacentr.bitrix24.ru',
                    location: { sheetId: 5 },
                    visibility: 'DOCUMENT',
                },
            },
        });
    });

    it('оформление нового листа — тем же запросом: метка, шапка, перенос слов, скрытые строка кодов и колонка ключей, формат даты', () => {
        const requests = newTabRequests(5, 'alfacentr.bitrix24.ru');
        expect(kinds(requests)).toEqual([
            'createDeveloperMetadata',
            'updateCells',
            'repeatCell',
            'updateDimensionProperties',
            'updateDimensionProperties',
            'repeatCell',
        ]);
        expect(requests[2]).toEqual({
            repeatCell: {
                range: { sheetId: 5, startRowIndex: 0, endRowIndex: 1 },
                cell: { userEnteredFormat: { wrapStrategy: 'WRAP' } },
                fields: 'userEnteredFormat.wrapStrategy',
            },
        });
        expect(requests[5]).toEqual({
            repeatCell: {
                range: {
                    sheetId: 5,
                    startRowIndex: 2,
                    startColumnIndex: 1,
                    endColumnIndex: 2,
                },
                cell: {
                    userEnteredFormat: {
                        numberFormat: { type: 'DATE', pattern: 'dd.mm.yyyy' },
                    },
                },
                fields: 'userEnteredFormat.numberFormat',
            },
        });
    });

    it('шапка — отрезками наших колонок: чужая (null) не попадает ни в один, её ячейки не трогаются', () => {
        const requests = headerRequests(
            9,
            ['Ключ', 'Дата', null, 'Звонки', 'План'],
            ['sheet:key', 'sheet:day', null, 'call:all', 'plan:calls'],
        );
        expect(requests).toEqual([
            {
                updateCells: {
                    start: { sheetId: 9, rowIndex: 0, columnIndex: 0 },
                    rows: [
                        {
                            values: [
                                { userEnteredValue: { stringValue: 'Ключ' } },
                                { userEnteredValue: { stringValue: 'Дата' } },
                            ],
                        },
                        {
                            values: [
                                {
                                    userEnteredValue: {
                                        stringValue: 'sheet:key',
                                    },
                                },
                                {
                                    userEnteredValue: {
                                        stringValue: 'sheet:day',
                                    },
                                },
                            ],
                        },
                    ],
                    fields: 'userEnteredValue',
                },
            },
            {
                updateCells: {
                    start: { sheetId: 9, rowIndex: 0, columnIndex: 3 },
                    rows: [
                        {
                            values: [
                                { userEnteredValue: { stringValue: 'Звонки' } },
                                { userEnteredValue: { stringValue: 'План' } },
                            ],
                        },
                        {
                            values: [
                                {
                                    userEnteredValue: {
                                        stringValue: 'call:all',
                                    },
                                },
                                {
                                    userEnteredValue: {
                                        stringValue: 'plan:calls',
                                    },
                                },
                            ],
                        },
                    ],
                    fields: 'userEnteredValue',
                },
            },
        ]);
    });

    it('чужая колонка в конце и все чужие — лишних отрезков нет', () => {
        expect(headerRequests(1, ['A', null], ['a', null])).toHaveLength(1);
        expect(headerRequests(1, [null, null], [null, null])).toEqual([]);
    });
});
