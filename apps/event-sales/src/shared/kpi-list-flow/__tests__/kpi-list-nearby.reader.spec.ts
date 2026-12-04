import { BitrixService } from '@/modules/bitrix';
import { KpiListNearbyReader } from '../services/kpi-list-nearby.reader';
import { makeSalesListsPortal } from './kpi-list.fixture';

/**
 * Строки списков рядом с событием отчёта — возможно, их уже записал сам
 * отчёт (у обычных строк код случайный). Образец 04.12.2026: ОП KPI 235171
 * в 11:09:45, ОП История 235175 — привязка CO_187019.
 */
const AT = new Date('2026-12-04T08:09:45.000Z'); // 11:09:45 по Москве
const TEN_MINUTES = 10 * 60 * 1000;

const make = (items: Record<number, Record<string, unknown>[]>) => {
    const get = jest.fn((dto: { IBLOCK_ID: string }) =>
        Promise.resolve({ result: items[Number(dto.IBLOCK_ID)] ?? [] }),
    );
    const bitrix = { listItem: { get } } as unknown as BitrixService;
    return {
        get,
        reader: new KpiListNearbyReader(bitrix, makeSalesListsPortal()),
    };
};

describe('KpiListNearbyReader', () => {
    it('точный фильтр по привязке и сутки вокруг события — без перебора списка', async () => {
        const { get, reader } = make({});

        await reader.find('CO_187019', AT, TEN_MINUTES);

        expect(get).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenCalledWith({
            IBLOCK_ID: '75',
            filter: {
                '=PROPERTY_5': 'CO_187019',
                '>PROPERTY_2': '2026-12-03',
                '<PROPERTY_2': '2026-12-05',
            },
        });
    });

    it('в ответ — только строки в окне ±10 минут по часам портала', async () => {
        const { reader } = make({
            75: [
                {
                    ID: '235171',
                    NAME: 'Холодный звонок',
                    CODE: 'kpi_187019_abc',
                    PROPERTY_2: { '901': '04.12.2026 11:09:45' },
                },
                {
                    ID: '235001',
                    NAME: 'Утренний звонок',
                    PROPERTY_2: { '902': '04.12.2026 09:00:00' },
                },
            ],
            77: [
                {
                    ID: '235175',
                    NAME: 'Холодный звонок',
                    PROPERTY_2: ['04.12.2026 11:18:00'],
                },
            ],
        });

        const rows = await reader.find('CO_187019', AT, TEN_MINUTES);

        expect(rows).toEqual([
            {
                listType: 'kpi',
                elementId: 235171,
                name: 'Холодный звонок',
                eventDate: '04.12.2026 11:09:45',
                code: 'kpi_187019_abc',
            },
            {
                listType: 'history',
                elementId: 235175,
                name: 'Холодный звонок',
                eventDate: '04.12.2026 11:18:00',
                code: null,
            },
        ]);
    });

    it('Битрикс не ответил — исключение, а не «рядом ничего нет»', async () => {
        const { get, reader } = make({});
        get.mockRejectedValueOnce(
            new Error('Request failed with status code 500'),
        );

        await expect(reader.find('CO_187019', AT, TEN_MINUTES)).rejects.toThrow(
            'status code 500',
        );
    });
});
