import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { SalesRosterReader } from '../lib/sales-roster.reader';

const DOMAIN = 'alfacentr.bitrix24.ru';

describe('SalesRosterReader', () => {
    it('сотрудники всех отделов продаж без повторов; нет фамилии — пусто, не undefined', async () => {
        const structure = {
            getStructure: jest.fn(() =>
                Promise.resolve({
                    salesDepartments: [
                        {
                            allUsers: [
                                { ID: 7, NAME: 'Анна', LAST_NAME: 'Тестова' },
                                { ID: '8', NAME: 'Пётр' },
                            ],
                        },
                        {
                            allUsers: [
                                { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
                            ],
                        },
                        {},
                    ],
                }),
            ),
        };
        const users = await new SalesRosterReader(structure as never).users(
            DOMAIN,
        );
        expect(users).toEqual([
            { ID: '7', NAME: 'Анна', LAST_NAME: 'Тестова' },
            { ID: '8', NAME: 'Пётр', LAST_NAME: '' },
        ]);
        expect(structure.getStructure).toHaveBeenCalledWith(
            DOMAIN,
            EDepartamentGroup.sales,
            0,
        );
    });

    it('отделов продаж нет — пусто', async () => {
        const structure = {
            getStructure: jest.fn(() => Promise.resolve({})),
        };
        expect(
            await new SalesRosterReader(structure as never).users(DOMAIN),
        ).toEqual([]);
    });
});
