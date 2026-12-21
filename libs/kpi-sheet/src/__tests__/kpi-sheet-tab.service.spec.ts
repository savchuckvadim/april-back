import { GOOGLE_SHEETS_ERROR, GoogleSheetsError } from '@lib/google-sheets';
import {
    KpiSheetTabService,
    newTabRequests,
} from '../services/kpi-sheet-tab.service';
import { FakeSheetSession } from './fake-sheet-session.fixture';

const TAB = 'April: данные';

describe('KpiSheetTabService', () => {
    it('чужие листы не трогаются: ищем по точному имени', async () => {
        const fake = new FakeSheetSession();
        await fake.addSheet({ title: 'Лист Дарьи' });
        await fake.addSheet({ title: 'april: данные' });
        const service = new KpiSheetTabService();
        expect((await service.find(fake.asSession(), TAB)).tab).toBeNull();
        const tab = await service.ensure(fake.asSession(), TAB);
        expect(tab.created).toBe(true);
        expect(fake.tabs.map(item => item.properties.title)).toEqual([
            'Лист Дарьи',
            'april: данные',
            TAB,
        ]);
        expect(fake.tab('Лист Дарьи').cells).toEqual([]);
    });

    it('лист появился между чтением и созданием («уже есть») — берётся найденный', async () => {
        const fake = new FakeSheetSession();
        const service = new KpiSheetTabService();
        jest.spyOn(fake, 'addSheet').mockImplementationOnce(() => {
            fake.tabs.push({
                properties: {
                    sheetId: 77,
                    title: TAB,
                    gridProperties: { columnCount: 26 },
                },
                cells: [],
                hidden: [],
                dateCells: new Set(),
            });
            return Promise.reject(
                new GoogleSheetsError(
                    GOOGLE_SHEETS_ERROR.badRequest,
                    'A sheet with the name already exists',
                    400,
                ),
            );
        });
        const tab = await service.ensure(fake.asSession(), TAB);
        expect(tab).toEqual(
            expect.objectContaining({ sheetId: 77, created: false }),
        );
    });

    it('оформление нового листа — тем же запросом: шапка, скрытые строка кодов и колонка ключей, формат даты', () => {
        const requests = newTabRequests(5);
        expect(requests.map(request => Object.keys(request)[0])).toEqual([
            'updateCells',
            'updateDimensionProperties',
            'updateDimensionProperties',
            'repeatCell',
        ]);
        expect(requests[3]).toEqual({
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
});
