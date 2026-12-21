import { KPI_SHEET_LOG_TAG } from '@lib/kpi-sheet';
import { KpiSheetUserNamesReader } from '../rows/kpi-sheet-user-names.reader';

describe('KpiSheetUserNamesReader: сотрудники вне отделов поверх общего чтеца', () => {
    it('id → BXUserDto; без имени — пустые строки; сбой — warn с меткой листа', async () => {
        const get = jest.fn().mockResolvedValueOnce({
            result: [
                { ID: '7', NAME: 'Ольга', LAST_NAME: 'Иванова' },
                { ID: '9' },
            ],
        });
        const warn = jest.fn();
        const users = await new KpiSheetUserNamesReader(
            { user: { get } } as never,
            { warn },
        ).users([7, 9]);
        expect(users).toEqual(
            new Map([
                [7, { ID: '7', NAME: 'Ольга', LAST_NAME: 'Иванова' }],
                [9, { ID: '9', NAME: '', LAST_NAME: '' }],
            ]),
        );

        get.mockRejectedValueOnce(new Error('обрыв'));
        const none = await new KpiSheetUserNamesReader(
            { user: { get } } as never,
            { warn },
        ).users([5]);
        expect(none.size).toBe(0);
        expect(warn).toHaveBeenCalledWith(
            `${KPI_SHEET_LOG_TAG} имена сотрудников 5 не прочитаны: обрыв`,
        );
    });
});
