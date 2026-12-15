import { ListTotalOverLimitError } from '../../digest/lib/digest-page-loader';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { DayStoreDayReader } from '../use-cases/day-store-day.reader';
import { dayStorePortalModel, listRow } from './day-store.fixture';

const readerOf = (api: object): DayStoreDayReader =>
    new DayStoreDayReader(
        api as never,
        resolveDayStoreListFields(dayStorePortalModel()),
    );

describe('DayStoreDayReader.read (полный день)', () => {
    it('весь портал по дате события: >= начало дня, < начало следующего; записи разобраны', async () => {
        const rows = [
            listRow({
                id: 1,
                type: 'call',
                action: 'done',
                user: 7,
                date: '14.12.2026 00:00:00',
            }),
            listRow({ id: 2, user: 8, date: '14.12.2026 11:00:00' }),
            listRow({ id: 3, user: 8, date: 'нет даты' }),
        ];
        const api = {
            call: jest.fn(() => Promise.resolve({ result: rows, total: 3 })),
            addCmdBatch: jest.fn(),
            callBatchWithConcurrency: jest.fn(),
        };
        const result = await readerOf(api).read('2026-12-14');

        expect(api.call).toHaveBeenCalledWith(
            'lists.element.get',
            expect.objectContaining({
                IBLOCK_ID: '55',
                filter: {
                    '>=PROPERTY_103': '14.12.2026',
                    '<PROPERTY_103': '15.12.2026',
                },
            }),
        );
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
        expect(result.total).toBe(3);
        // Запись ровно в полночь — в своём дне.
        expect(result.facts.map(fact => fact.elementId)).toEqual([1, 2]);
        expect(result.issues).toEqual({
            noType: 1,
            noAction: 1,
            noDate: 1,
            noId: 0,
        });
    });

    it('total первой страницы больше предела — ошибка сразу, остальные страницы не читаются', async () => {
        const api = {
            call: jest.fn(() =>
                Promise.resolve({
                    result: [listRow({ id: 1, user: 7, date: '14.12.2026' })],
                    total: 25_000,
                }),
            ),
            addCmdBatch: jest.fn(),
            callBatchWithConcurrency: jest.fn(),
        };
        await expect(readerOf(api).read('2026-12-14')).rejects.toBeInstanceOf(
            ListTotalOverLimitError,
        );
        expect(api.addCmdBatch).not.toHaveBeenCalled();
        expect(api.callBatchWithConcurrency).not.toHaveBeenCalled();
    });
});
