import { PlanRosterService } from '../services/plan-roster.service';

/*
 * Ростер планов: сотрудники отделов продаж (структура) и все с личными
 * нормами; отдельно — только продажи, с мягким отказом (экран норм и
 * перенос из-за структуры не падают).
 */

const DOMAIN = 'alfacentr.bitrix24.ru';

function makeService(structureFails = false) {
    const structure = {
        getStructure: jest.fn(() =>
            structureFails
                ? Promise.reject(new Error('Битрикс недоступен'))
                : Promise.resolve({
                      salesDepartments: [
                          { allUsers: [{ ID: '31' }, { ID: '25' }] },
                          { allUsers: [{ ID: '25' }, { ID: '0' }] },
                      ],
                  }),
        ),
    };
    const repository = {
        personalNormUserIds: jest.fn().mockResolvedValue([90, 25]),
    };
    const service = new PlanRosterService(
        structure as never,
        repository as never,
    );
    return { service, structure, repository };
}

describe('PlanRosterService', () => {
    it('ростер — продажи и владельцы личных норм, без повторов и нулей, по возрастанию', async () => {
        const { service } = makeService();

        await expect(service.rosterOf(DOMAIN, 7n)).resolves.toEqual([
            25, 31, 90,
        ]);
    });

    it('только продажи; структура не прочиталась — null, а не ошибка', async () => {
        await expect(
            makeService().service.salesUserIdsOrNull(DOMAIN),
        ).resolves.toEqual([25, 31]);
        await expect(
            makeService(true).service.salesUserIdsOrNull(DOMAIN),
        ).resolves.toBeNull();
    });
});
