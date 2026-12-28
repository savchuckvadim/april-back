import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    GARANT_DOMAIN,
    GARANT_OS_IDS,
    type GarantInternalPortal,
    garantInternalPortal,
    garantServicePortal,
    makeGarantStand,
} from './fixtures/garant-portal.fixture';

/*
 * Отдел сервиса: какой отдел взять, решает админка (страница «Отдел»).
 * Структура — как на портале с филиалами: отделы сервиса лежат в разных
 * ветках и называются по-разному.
 */

const ids = (list: { ID?: number | string }[]): number[] =>
    list.map(item => Number(item.ID)).sort((a, b) => a - b);

const load = async (
    portal: GarantInternalPortal,
    group = EDepartamentGroup.service,
) => {
    const stand = makeGarantStand(portal);
    const { department } = await stand.departments.getFullDepartment(
        GARANT_DOMAIN,
        group,
    );
    const [key] = stand.redis.set.mock.calls[0] as [string];
    return { department, key, apiCall: stand.apiCall };
};

describe('отдел сервиса из админки', () => {
    it('выбран один отдел — снимок по нему, его ID в ключе кэша', async () => {
        const { department, key } = await load(garantServicePortal());

        expect(department.department).toBe(57);
        expect(ids(department.generalDepartment)).toEqual([57]);
        expect(ids(department.childrenDepartments)).toEqual([58]);
        expect(ids(department.allUsers)).toEqual([504, 505]);
        expect(key).toMatch(/_service_single_57_v4$/);
    });

    it('не выбран — прежний отдел 9 и прежний ключ', async () => {
        const { department, key, apiCall } = await load({ departaments: [] });

        expect(department.department).toBe(9);
        expect(apiCall).toHaveBeenCalledWith('department.get', { ID: 9 });
        expect(key).toMatch(/_service_single_v4$/);
    });

    it('несколько отделов — все отделы сервиса портала вместе с группами', async () => {
        const { department, key } = await load(
            garantServicePortal({ is_multiple: 1 }),
        );

        expect(department.department).toBe(0);
        expect(ids(department.generalDepartment)).toEqual(GARANT_OS_IDS);
        expect(ids(department.childrenDepartments)).toEqual([58]);
        expect(ids(department.allUsers)).toEqual([
            12, 13, 501, 502, 503, 504, 505,
        ]);
        expect(key).toMatch(/_service_multi_default_v4$/);
    });

    it('продажи не задеты: отдел из модели портала, ключ прежний', async () => {
        const { department, key } = await load(
            garantInternalPortal(0),
            EDepartamentGroup.sales,
        );

        expect(department.department).toBe(1);
        expect(key).toMatch(/_sales_single_v4$/);
    });
});
